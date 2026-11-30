"""Reports what this installation can import or execute right now."""

import importlib.metadata
import importlib.util
import shutil
import subprocess
from functools import lru_cache

PYTHON = [
    ("OpenCV", "Plan vectorisation, image checks", "cv2", "opencv-python-headless"),
    ("PDFium", "PDF rendering", "pypdfium2", "pypdfium2"),
    ("ezdxf", "DXF reading", "ezdxf", "ezdxf"),
    ("COLMAP", "Camera positions from photos", "pycolmap", "pycolmap"),
    ("Open3D", "Point clouds and meshes", "open3d", "open3d-cpu"),
]
BINARIES = [
    ("Blender", "Geometry processing and GLB export", ["blender", "--version"]),
]


def _python_engine(name: str, purpose: str, module: str, dist: str) -> dict:
    found = importlib.util.find_spec(module) is not None
    detail = "Not installed"
    if found:
        try:
            detail = importlib.metadata.version(dist)
        except importlib.metadata.PackageNotFoundError:
            detail = "Installed"
    return {"name": name, "purpose": purpose, "available": found, "detail": detail}


def _binary_engine(name: str, purpose: str, command: list[str]) -> dict:
    path = shutil.which(command[0])
    if not path:
        return {"name": name, "purpose": purpose, "available": False, "detail": "Not installed"}
    try:
        out = subprocess.run([path, *command[1:]], capture_output=True, text=True, timeout=20, check=True).stdout
        return {"name": name, "purpose": purpose, "available": True, "detail": (out.strip().splitlines() or ["Installed"])[0][:80]}
    except (OSError, subprocess.SubprocessError):
        return {"name": name, "purpose": purpose, "available": False, "detail": "Installed but does not run"}


def _model(name: str, purpose: str, folder: str, allowed: bool = True, why: str = "") -> dict:
    from .inference import engines

    runnable = importlib.util.find_spec("torch") is not None and importlib.util.find_spec("transformers") is not None
    if not runnable or not engines.present(folder):
        return {"name": name, "purpose": purpose, "available": False, "detail": "Not installed"}
    return {"name": name, "purpose": purpose, "available": allowed, "detail": "Ready" if allowed else why}


def _models() -> list[dict]:
    from .inference import engines

    return [
        _model("Depth Anything V2", "Depth from a photo", "depth"),
        _model("Depth Anything V2 Metric", "Depth in metres", "depth-metric", engines.metric_allowed(), "Switched off: licence not cleared"),
        _model("Grounding DINO", "Finding doors, windows and furniture", "detector"),
        _model("SAM 2", "Object outlines", "sam2"),
    ]


@lru_cache(maxsize=1)
def report() -> dict:
    device = "cpu"
    if importlib.util.find_spec("torch"):
        import torch

        device = "cuda" if torch.cuda.is_available() else "cpu"
    return {"device": device, "engines": [_python_engine(*e) for e in PYTHON] + _models() + [_binary_engine(*b) for b in BINARIES]}
