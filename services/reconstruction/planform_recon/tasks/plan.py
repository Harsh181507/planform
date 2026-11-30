"""Turn one drawing into walls and openings, plus the straightened image they refer to."""

from collections.abc import Callable
from pathlib import Path

from PIL import Image

from ..imaging import decode as dec
from ..plan.vectorize import vectorize

Report = Callable[[str, float, str], None]


def run(path: str, mime: str, out_dir: str, report: Report) -> dict:
    report("ANALYZING", 15, "Reading the drawing")
    decoded = None if mime == "image/vnd.dxf" else dec.decode(path, mime)
    report("SEGMENTING", 35, "Finding walls, doors and windows")
    result = vectorize(decoded, path, mime)
    report("EXPORTING", 85, "Saving the straightened drawing")
    Image.fromarray(result["image"]).save(Path(out_dir) / "plan.webp", "WEBP", quality=88)
    return result["plan"]
