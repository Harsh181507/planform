"""Inspect one uploaded file: decode safely, measure, write a preview and a thumbnail."""

from collections.abc import Callable
from pathlib import Path

import numpy as np
from PIL import Image

from ..imaging import decode as dec
from ..imaging import metrics as met

Report = Callable[[str, float, str], None]

PREVIEW_LONG_SIDE = 2048
THUMB_LONG_SIDE = 480

# Starting points, not validated thresholds. They only produce advice and never reject a file.
MIN_PLAN_SIDE = 800
MIN_PHOTO_SIDE = 1000
BLUR_LIMIT = {"FLOOR_PLAN": 120.0, "ROOM_PHOTOS": 40.0}
CONTRAST_LIMIT = 18.0
SKEW_LIMIT = 0.7
INK_LIMIT = 0.40


def run(path: str, mime: str, source_type: str, out_dir: str, report: Report) -> dict:
    report("ANALYZING", 20, "Reading the file")
    d = dec.decode(path, mime)
    assert d.rgb is not None
    report("ANALYZING", 45, "Measuring image quality")
    gray = met.to_gray(d.rgb)
    plan = source_type == "FLOOR_PLAN"
    scanned = d.kind != "dxf"
    # A DXF preview is drawn by us, so judging its sharpness would only measure our own renderer.
    sharp = met.sharpness(gray) if scanned else None
    contrast = met.contrast(gray) if scanned else None
    ink = met.ink_ratio(gray) if plan and scanned else None
    skew = met.skew_degrees(gray) if plan and scanned else None
    _advise(d, plan, source_type, sharp, contrast, ink, skew)

    report("EXPORTING", 70, "Writing previews")
    for name, side, quality in (("preview.webp", PREVIEW_LONG_SIDE, 85), ("thumbnail.webp", THUMB_LONG_SIDE, 78)):
        Image.fromarray(np.ascontiguousarray(met.fit(d.rgb, side))).save(Path(out_dir) / name, "WEBP", quality=quality)
    return {
        "kind": d.kind, "widthPx": d.width_px, "heightPx": d.height_px, "pageCount": d.page_count,
        "sharpness": _r(sharp), "contrast": _r(contrast), "inkRatio": _r(ink, 4), "skewDegrees": skew,
        "dxf": d.dxf, "warnings": d.warnings,
    }


def _r(v: float | None, digits: int = 2) -> float | None:
    return None if v is None else round(v, digits)


def _advise(d: dec.Decoded, plan: bool, source: str, sharp, contrast, ink, skew) -> None:
    if d.kind == "dxf":
        return
    if d.kind == "raster" and max(d.width_px or 0, d.height_px or 0) < (MIN_PLAN_SIDE if plan else MIN_PHOTO_SIDE):
        d.warn("LOW_RESOLUTION", f"{d.width_px} x {d.height_px} px is small. Thin walls and details may be missed.")
    if contrast is not None and contrast < CONTRAST_LIMIT:
        d.warn("LOW_CONTRAST", "Lines are hard to tell from the background." if plan else "The image has very little contrast.")
    elif sharp is not None and sharp < BLUR_LIMIT[source]:
        d.warn("BLURRY", "The image looks soft. A sharper scan or photo will give better results.")
    if ink is not None and ink > INK_LIMIT:
        d.warn("NOT_LINE_ART", "This looks more like a photo or a filled rendering than a line drawing.")
    if skew is not None and abs(skew) > SKEW_LIMIT:
        d.warn("SKEWED", f"The drawing is rotated by about {abs(skew):.1f} degrees.")
