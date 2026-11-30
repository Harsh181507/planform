"""The whole pipeline for one drawing."""

import re

import cv2
import numpy as np

from ..imaging.decode import Decoded
from . import joints
from .prepare import deskew, ink_masks, normalise_size, stroke_width
from .types import Plan
from .walls import bars, filled_mask, hollow_mask, line_width, paint

WALL_LAYER = re.compile(r"(^|[^a-z])(wall|walls|mur|murs|wand|wande|muro|muros|parede|mauer)([^a-z]|$)", re.I)
MAX_INK = 0.42
MAX_PIECES = 300
MAX_WALLS = 2000


def vectorize_raster(rgb: np.ndarray) -> tuple[Plan, np.ndarray, float]:
    """Returns the plan, the straightened image its coordinates refer to, and the rotation applied."""
    img, angle = deskew(normalise_size(rgb))
    ink, fine = ink_masks(img)
    return vectorize_ink(ink, fine=fine), img, angle


def vectorize_ink(ink: np.ndarray, wall_ink: np.ndarray | None = None, fine: np.ndarray | None = None) -> Plan:
    """wall_ink limits where walls are looked for. Doors and windows are still looked for everywhere.

    fine adds faint lines to ink: too ragged to measure walls by, good enough to recognise symbols.
    """
    fine = ink if fine is None else fine
    src = ink if wall_ink is None else wall_ink
    # Drawings are mostly paper. Photographs and noise are not.
    if not src.any() or fine.mean() > MAX_INK:
        return _nothing()
    sw = stroke_width(src)
    lw = line_width(src, sw)
    span = _span(src)

    mask, solid = filled_mask(src, sw, lw)
    walls, outer = bars(mask)
    mode = "filled"
    if sum(w.length for w in walls) < 1.5 * span:
        lines = fine if wall_ink is None else src
        # No solid walls here, so everything wide enough to see is linework, however softly scanned.
        lw = line_width(lines, stroke_width(lines), max(9.0, 0.008 * max(lines.shape)))
        mask, solid, add = hollow_mask(lines, lw)
        mode = "hollow"
        walls, outer = bars(mask)
        for w in walls:
            w.thickness = max(1.0, w.thickness + add)
            w.confidence *= 0.85
    if not walls or sum(w.length for w in walls) < 0.5 * span:
        return _nothing()

    crowded = len(walls) > MAX_PIECES
    if crowded:
        # Joining is quadratic. Drawings have tens of pieces; only photographs and noise have this many.
        walls = sorted(walls, key=lambda w: -w.length)[:MAX_PIECES]
    walls, panels = joints.split_panels(walls, outer)
    if panels:
        erase = np.zeros(mask.shape, np.uint8)
        for p in panels:
            paint(erase, p, grow=2.0)
        # The walls they touch were found separately, so nothing of those is lost.
        for w in walls:
            paint(erase, w, grow=1.0, value=0)
        mask = mask & (erase == 0)
    joints.snap(walls, outer)
    walls = joints.merge_duplicates(walls)
    ev = joints.Evidence(fine, mask, solid, lw, panels)
    walls = joints.bridge(walls, ev, outer, passages=False)
    joints.snap(walls, outer)
    walls, islands = joints.drop_islands(walls)
    walls = joints.bridge(walls, ev, outer, passages=True)
    joints.snap(walls, outer)
    walls, dropped = joints.drop_isolated(walls, outer)
    walls = [w for w in walls if w.length >= 0.5 * outer]
    # Ends that had snapped to a piece since dropped still need their real neighbour.
    joints.snap(walls, outer)
    joints.settle_panels(walls)
    for w in walls:
        _fit_openings(w)
    plan = Plan(walls[:MAX_WALLS], mode)
    dropped += islands
    if dropped:
        plan.warn("IGNORED_MARKS", f"{dropped} short solid marks were ignored because they touch no wall.")
    if crowded:
        plan.warn("CROWDED", "The drawing has an unusual number of solid strokes. Only the longest were used, so check the result closely.")
    unsure = sum(1 for w in walls for o in w.openings if o.kind == "void")
    if unsure:
        plan.warn("UNMARKED_GAPS", f"{unsure} gaps have no door or window symbol and were read as open passages. Check them.")
    if mode == "hollow":
        plan.warn("OUTLINED_WALLS", "Walls are drawn as outlines. Furniture drawn the same way can be mistaken for walls.")
    return plan


def _fit_openings(w) -> None:
    """Snapping moves ends by a few pixels, so openings near them are trimmed to stay inside."""
    kept, last = [], 0.0
    for o in sorted(w.openings, key=lambda x: x.offset):
        lo, hi = max(last, o.offset - o.width / 2), min(w.length, o.offset + o.width / 2)
        if hi - lo < 2:
            continue
        o.offset, o.width, last = (lo + hi) / 2, hi - lo, hi
        kept.append(o)
    w.openings = kept


def _span(ink: np.ndarray) -> float:
    ys, xs = np.flatnonzero(ink.any(axis=1)), np.flatnonzero(ink.any(axis=0))
    return float(max(xs[-1] - xs[0], ys[-1] - ys[0]))


def _nothing() -> Plan:
    p = Plan([], "none")
    p.warn("NO_WALLS", "No walls were recognised. Walls drawn as single lines cannot be detected. You can trace them by hand.")
    return p


DXF_LONG_SIDE = 3000
DXF_LINE = 3


def vectorize_dxf(path: str) -> tuple[Plan, np.ndarray, dict | None]:
    """CAD linework is drawn at a known scale and read by the same pipeline. Returns a calibration when units are declared."""
    from ..imaging.decode import read_dxf_lines

    doc, lines, _ = read_dxf_lines(path)
    pts = np.concatenate([p for p, _ in lines])
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    pad = 60
    scale = (DXF_LONG_SIDE - 2 * pad) / float((hi - lo).max())
    size = np.ceil((hi - lo) * scale).astype(int) + 2 * pad
    shape = int(size[1]), int(size[0])
    all_ink, wall_ink = np.zeros(shape, np.uint8), np.zeros(shape, np.uint8)
    for p, layer in lines:
        px = (p - lo) * scale + pad
        px[:, 1] = shape[0] - px[:, 1]
        # cv2 coordinates are pixel centres; plan coordinates put pixel n at [n, n + 1].
        q = [np.round((px - 0.5) * 16).astype(np.int32)]
        cv2.polylines(all_ink, q, False, 1, DXF_LINE, cv2.LINE_8, 4)
        if WALL_LAYER.search(layer):
            cv2.polylines(wall_ink, q, False, 1, DXF_LINE, cv2.LINE_8, 4)
    plan = vectorize_ink(all_ink > 0, wall_ink > 0 if wall_ink.any() else None)
    if wall_ink.any():
        plan.warn("WALL_LAYERS", "Walls were read from the layers named as walls.")
    image = np.where(all_ink[..., None] > 0, np.uint8(30), np.uint8(255)).repeat(3, axis=2)
    metres = {1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1.0}.get(doc.units)
    calibration = None
    if metres:
        length_px = float((hi - lo)[0] * scale)
        y = float(shape[0] - pad)
        if length_px >= 10 and 0.05 <= float((hi - lo)[0] * metres) <= 1000:
            calibration = {
                "pointA": [float(pad), y], "pointB": [round(pad + length_px, 3), y],
                "distanceMeters": float((hi - lo)[0] * metres), "source": "file-units",
            }
    return plan, image, calibration


def vectorize(decoded: Decoded | None, path: str, mime: str) -> dict:
    """Job result in the shape of planResult in packages/contracts. The image is returned under 'image'."""
    if mime == "image/vnd.dxf":
        plan, image, calibration = vectorize_dxf(path)
        angle = 0.0
    else:
        assert decoded is not None and decoded.rgb is not None
        plan, image, angle = vectorize_raster(decoded.rgb)
        calibration = None
    h, w = image.shape[:2]
    return {
        "image": image,
        "plan": {
            "imageWidth": w, "imageHeight": h, "mode": plan.mode, "rotationDegrees": round(angle, 2),
            "geometry": plan.geometry(), "suggestedCalibration": calibration, "warnings": plan.warnings,
        },
    }
