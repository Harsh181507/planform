"""Model engines for the photo worker. Each loads from MODELS_DIR on first use and never from the network."""

import os
from pathlib import Path

import numpy as np

from .registry import register

# Progress bars and advice from the libraries would only clutter the worker log.
os.environ.setdefault("TRANSFORMERS_VERBOSITY", "error")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

# What the detector is asked for, and what a detection means to the rest of the pipeline.
FURNITURE = (
    "sofa", "armchair", "chair", "office chair", "coffee table", "dining table", "desk", "bed", "nightstand", "wardrobe", "bookshelf", "television",
    "refrigerator", "toilet", "sink", "lamp", "potted plant", "rug",
)
OPENINGS = ("door", "window")
# The detector reads a limited number of words at once, and mixes neighbours up when given many.
PROMPTS = (OPENINGS + ("curtain",), FURNITURE[:9], FURNITURE[9:])


def models_dir() -> Path:
    return Path(os.environ.get("MODELS_DIR", "/models"))


def present(name: str) -> bool:
    return (models_dir() / name / "model.safetensors").exists()


def metric_allowed() -> bool:
    """The metric model states no licence, so it runs only where someone has decided that it may."""
    return os.environ.get("ALLOW_METRIC_DEPTH") == "true" and present("depth-metric")


def device() -> str:
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"


class DepthEngine:
    def __init__(self, name: str, metric: bool):
        import torch
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation

        torch.manual_seed(0)
        path = models_dir() / name
        self.metric = metric
        self.device = device()
        self.processor = AutoImageProcessor.from_pretrained(path, local_files_only=True)
        self.model = AutoModelForDepthEstimation.from_pretrained(path, local_files_only=True).to(self.device).eval()

    def estimate(self, rgb: np.ndarray) -> np.ndarray:
        """Metres when metric, otherwise something affine to inverse depth. Same height and width as the image."""
        import torch

        x = self.processor(images=rgb, return_tensors="pt").to(self.device)
        with torch.inference_mode():
            d = self.model(**x).predicted_depth
            d = torch.nn.functional.interpolate(d[:, None], size=rgb.shape[:2], mode="bilinear", align_corners=False)[0, 0]
        return d.cpu().numpy().astype(np.float32)


class Detector:
    def __init__(self):
        from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor

        path = models_dir() / "detector"
        self.device = device()
        self.processor = AutoProcessor.from_pretrained(path, local_files_only=True)
        self.model = AutoModelForZeroShotObjectDetection.from_pretrained(path, local_files_only=True).to(self.device).eval()

    def detect(self, rgb: np.ndarray, threshold: float = 0.3) -> list[dict]:
        import torch
        from PIL import Image

        img = Image.fromarray(rgb)
        out = []
        for words in PROMPTS:
            x = self.processor(images=img, text=". ".join(words) + ".", return_tensors="pt").to(self.device)
            with torch.inference_mode():
                y = self.model(**x)
            r = self.processor.post_process_grounded_object_detection(y, x["input_ids"], threshold=threshold, text_threshold=0.25, target_sizes=[rgb.shape[:2]])[0]
            for score, text, box in zip(r["scores"], r.get("text_labels", r.get("labels")), r["boxes"]):
                label = best_word(str(text), words)
                if label:
                    out.append({"label": label, "score": float(score), "box": [float(v) for v in box]})
        return suppress(out)


def best_word(text: str, words) -> str | None:
    """The detector sometimes returns several words, or part of one. The longest known phrase wins."""
    text = text.lower().strip()
    hits = [w for w in words if w in text] or [w for w in words if text and text in w]
    return max(hits, key=len) if hits else None


def iou(a, b) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    inter = w * h
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter)


def suppress(items: list[dict], limit: float = 0.6) -> list[dict]:
    kept: list[dict] = []
    for d in sorted(items, key=lambda x: -x["score"]):
        if all(iou(d["box"], k["box"]) < limit for k in kept):
            kept.append(d)
    return kept


class Segmenter:
    def __init__(self):
        from transformers import Sam2Model, Sam2Processor

        path = models_dir() / "sam2"
        self.device = device()
        self.processor = Sam2Processor.from_pretrained(path, local_files_only=True)
        self.model = Sam2Model.from_pretrained(path, local_files_only=True).to(self.device).eval()

    def masks(self, rgb: np.ndarray, boxes: list[list[float]]) -> list[np.ndarray]:
        """One mask per box."""
        import torch

        if not boxes:
            return []
        x = self.processor(images=rgb, input_boxes=[boxes], return_tensors="pt").to(self.device)
        with torch.inference_mode():
            y = self.model(**x, multimask_output=False)
        m = self.processor.post_process_masks(y.pred_masks.cpu(), x["original_sizes"])[0]
        return [np.asarray(v[0]).astype(bool) for v in m]


def install() -> None:
    """Registers only what is really there."""
    if present("depth-metric") and metric_allowed():
        register("depth", lambda: DepthEngine("depth-metric", True))
    elif present("depth"):
        register("depth", lambda: DepthEngine("depth", False))
    if present("detector"):
        register("detector", Detector)
    if present("sam2"):
        register("segmenter", Segmenter)
