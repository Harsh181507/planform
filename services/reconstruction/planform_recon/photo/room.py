"""From a fitted layout and detections to the editable draft: walls, openings and furniture in plan pixels."""

import math
from dataclasses import dataclass, field

import cv2
import numpy as np

from ..model.objects import catalog
from ..plan.types import new_id
from .layout import Layout

PPM = 100.0  # plan pixels per nominal metre
MARGIN = 1.0  # metres around the room
WALL_THICKNESS = 0.12

# Detector word to catalog item. Some depend on measured size.
ITEMS = {
    "sofa": "sofa-3", "armchair": "armchair", "chair": "chair", "office chair": "office-chair", "coffee table": "coffee-table", "dining table": "dining-table",
    "desk": "desk", "nightstand": "nightstand", "wardrobe": "wardrobe", "bookshelf": "bookshelf", "television": "tv-unit", "refrigerator": "fridge",
    "toilet": "toilet", "sink": "basin", "lamp": "floor-lamp", "potted plant": "plant", "rug": "rug",
}
ROOM_HINTS = {"bed": "bedroom", "sofa": "living", "refrigerator": "kitchen", "toilet": "bathroom", "dining table": "dining", "desk": "office", "office chair": "office"}


@dataclass
class Found:
    """Something seen, in room coordinates (x, height above floor, z)."""
    label: str
    score: float
    lo: np.ndarray
    hi: np.ndarray
    wall: str | None = None
    views: int = 1


@dataclass
class Colors:
    floor: str | None = None
    ceiling: str | None = None
    walls: dict[str, str] = field(default_factory=dict)


def hexa(rgb: np.ndarray) -> str:
    return "#" + "".join(f"{int(np.clip(round(v), 0, 255)):02x}" for v in rgb)


def surface_colors(layout: Layout, room_pts: np.ndarray, colors: np.ndarray) -> Colors:
    def median(mask):
        return hexa(np.median(colors[mask], axis=0)) if mask.sum() > 60 else None
    out = Colors(median(np.abs(room_pts[:, 1] - layout.floor) < 0.06))
    if layout.ceiling is not None:
        out.ceiling = median(np.abs(room_pts[:, 1] - layout.ceiling) < 0.06)
    for name, axis in (("left", 0), ("right", 0), ("back", 2), ("front", 2)):
        s = layout.sides[name]
        c = median((np.abs(room_pts[:, axis] - s.offset) < 0.06) & (room_pts[:, 1] > layout.floor + 0.3)) if s.observed else None
        if c:
            out.walls[name] = c
    return out


def opening_on_wall(layout: Layout, origin: np.ndarray, dirs: np.ndarray, label: str, score: float) -> Found | None:
    """Rays through a door or window, from the camera to the wall they reach first."""
    o, d = layout.to_room(origin[None])[0], layout.to_room(dirs)
    best: dict[str, list[np.ndarray]] = {}
    for ray in d:
        hit = None
        for name, axis in (("left", 0), ("right", 0), ("back", 2), ("front", 2)):
            s = layout.sides[name]
            if not s.observed or abs(ray[axis]) < 1e-6:
                continue
            t = (s.offset - o[axis]) / ray[axis]
            if t > 0.2 and (hit is None or t < hit[0]):
                hit = t, name
        if hit:
            best.setdefault(hit[1], []).append(o + ray * hit[0])
    if not best:
        return None
    name, pts = max(best.items(), key=lambda kv: len(kv[1]))
    if len(pts) < 0.6 * len(d):
        return None
    P = np.array(pts)
    P[:, 1] -= layout.floor
    return Found(label, score, np.percentile(P, 4, axis=0), np.percentile(P, 96, axis=0), name)


def object_box(layout: Layout, pts: np.ndarray, label: str, score: float) -> Found | None:
    if len(pts) < 40:
        return None
    p = layout.to_room(pts)
    p[:, 1] -= layout.floor
    lo, hi = np.percentile(p, 4, axis=0), np.percentile(p, 96, axis=0)
    return Found(label, score, lo, hi) if hi[1] > 0.02 and lo[1] < 2.4 else None


def merge(found: list[Found]) -> list[Found]:
    """The same thing seen in several photos."""
    out: list[Found] = []
    for f in sorted(found, key=lambda x: -x.score):
        c = (f.lo + f.hi) / 2
        twin = None
        for g in out:
            if g.label != f.label or g.wall != f.wall:
                continue
            reach = 0.5 * float(np.max((g.hi - g.lo)[[0, 2]])) + 0.15
            if float(np.hypot(*(((g.lo + g.hi) / 2 - c)[[0, 2]]))) < reach:
                twin = g
                break
        if twin is None:
            out.append(f)
        else:
            n = twin.views
            # Averages resist one bad view better than unions do.
            twin.lo, twin.hi, twin.views = (twin.lo * n + f.lo) / (n + 1), (twin.hi * n + f.hi) / (n + 1), n + 1
    return out


def settle(found: list[Found], views_needed: int = 1) -> list[Found]:
    """Drops what only one of several photos shows, and all but the surest of things that would stand in the same place."""
    kept: list[Found] = []
    for f in sorted(found, key=lambda x: -x.score * min(x.views, 3)):
        if f.views < views_needed:
            continue
        if f.wall is None and f.label != "rug" and any(_same_floor(f, g) for g in kept if g.wall is None and g.label != "rug"):
            continue
        kept.append(f)
    return kept


def _same_floor(a: Found, b: Found) -> bool:
    w = np.minimum(a.hi, b.hi) - np.maximum(a.lo, b.lo)
    if w[0] <= 0 or w[2] <= 0 or w[1] <= 0.05:
        return False
    area = lambda f: max(1e-6, float((f.hi - f.lo)[0] * (f.hi - f.lo)[2]))  # noqa: E731
    return float(w[0] * w[2]) > 0.35 * min(area(a), area(b))


def build_draft(layout: Layout, found: list[Found], colors: Colors, cap: float, mode: str, stats: dict, scale_source: str) -> dict:
    """The draft without its image. `cap` limits confidence: nothing from one photo is sure."""
    x0, z0 = layout.sides["left"].offset - MARGIN, layout.sides["back"].offset - MARGIN

    def px(x: float, z: float) -> list[float]:
        return [round((x - x0) * PPM, 2), round((z - z0) * PPM, 2)]

    h = WALL_THICKNESS / 2
    L, R = layout.sides["left"].offset - h, layout.sides["right"].offset + h
    B, F = layout.sides["back"].offset - h, layout.sides["front"].offset + h
    # Clockwise on the plan, so openings measure from each wall's start.
    corners = {"back": ((L, B), (R, B)), "right": ((R, B), (R, F)), "front": ((R, F), (L, F)), "left": ((L, F), (L, B))}
    walls, ids = [], {}
    for name, (a, b) in corners.items():
        s = layout.sides[name]
        ids[name] = new_id("wall")
        conf = round(min(cap, 0.35 + 0.6 * s.support), 2) if s.observed else 0.15
        walls.append({"id": ids[name], "start": px(*a), "end": px(*b), "thickness": WALL_THICKNESS * PPM, "confidence": conf, "origin": "detected", "confirmed": False})

    openings = []
    for name, (a, b) in corners.items():
        axis = 0 if name in ("back", "front") else 2
        start, length = (a[0] if axis == 0 else a[1]), math.dist(a, b)
        sign = 1 if (b[0] - a[0] if axis == 0 else b[1] - a[1]) > 0 else -1
        taken: list[tuple[float, float]] = []
        for f in sorted((x for x in found if x.wall == name and x.label in ("door", "window")), key=lambda x: -x.score * x.views):
            d0, d1 = sorted(((f.lo[axis] - start) * sign, (f.hi[axis] - start) * sign))
            d0, d1 = max(d0, 0.08), min(d1, length - 0.08)
            if d1 - d0 < 0.3 or any(d0 < t1 + 0.04 and d1 > t0 - 0.04 for t0, t1 in taken):
                continue
            taken.append((d0, d1))
            top = float(f.hi[1]) if layout.ceiling is None else min(float(f.hi[1]), layout.ceiling - layout.floor - 0.03)
            sill = 0.0 if f.label == "door" else max(0.05, float(f.lo[1]))
            if top - sill < 0.3:
                continue
            openings.append({
                "id": new_id("open"), "wallId": ids[name], "kind": f.label, "offset": round((d0 + d1) / 2 * PPM, 2), "width": round((d1 - d0) * PPM, 2),
                "hinge": None, "side": None, "confidence": round(min(cap, f.score), 2), "origin": "detected", "confirmed": False,
                "sill": round(sill * PPM, 2), "height": round((top - sill) * PPM, 2),
            })

    objects = [o for o in (_furniture(f, layout, px, cap) for f in found if f.label in ITEMS or f.label == "bed") if o]
    votes: dict[str, float] = {}
    for f in found:
        if f.label in ROOM_HINTS:
            votes[ROOM_HINTS[f.label]] = votes.get(ROOM_HINTS[f.label], 0) + f.score
    return {
        "imageWidth": int(math.ceil((layout.sides["right"].offset + MARGIN - x0) * PPM)), "imageHeight": int(math.ceil((layout.sides["front"].offset + MARGIN - z0) * PPM)),
        "mode": mode, "rotationDegrees": 0, "geometry": {"walls": walls, "openings": openings}, "suggestedCalibration": None, "warnings": [],
        "photo": {
            "pixelsPerMeter": PPM, "scaleSource": scale_source, "wallHeight": round((layout.ceiling - layout.floor) * PPM, 2) if layout.ceiling is not None else None,
            "objects": objects, "surfaces": {"floor": colors.floor, "ceiling": colors.ceiling, "walls": {ids[k]: v for k, v in colors.walls.items()}},
            "category": max(votes, key=votes.get) if votes else "unknown", "unseenWalls": [ids[n] for n, s in layout.sides.items() if not s.observed], "stats": stats,
        },
    }


def _furniture(f: Found, layout: Layout, px, cap: float) -> dict | None:
    size = f.hi - f.lo
    item = ITEMS.get(f.label)
    if f.label == "bed":
        item = "bed-king" if min(size[0], size[2]) > 1.25 or max(size[0], size[2]) > 2.3 else "bed-single"
    if f.label == "coffee table" and size[1] > 0.62:
        item = "dining-table"
    c = catalog()[item]
    center = (f.lo + f.hi) / 2
    # Back to the nearest seen wall. The catalog's backs are at -Z.
    gaps = {
        "left": f.lo[0] - layout.sides["left"].offset, "right": layout.sides["right"].offset - f.hi[0],
        "back": f.lo[2] - layout.sides["back"].offset, "front": layout.sides["front"].offset - f.hi[2],
    }
    seen = {k: v for k, v in gaps.items() if layout.sides[k].observed}
    wall = min(seen, key=seen.get) if seen else "back"
    turn = {"back": 0.0, "front": math.pi, "left": math.pi / 2, "right": -math.pi / 2}[wall]
    along, across = (size[0], size[2]) if wall in ("back", "front") else (size[2], size[0])

    def clamp(v, k):
        return float(min(max(v, c["minSize"][k]), c["maxSize"][k]))
    # Only the near side of a thing is seen, so its depth comes out short. The catalog's is the better guess.
    width, depth = clamp(along, "width"), clamp(max(across, 0.85 * c["size"]["depth"]), "depth")
    height = c["size"]["height"] if item == "rug" else clamp(f.hi[1], "height")
    x, z = float(center[0]), float(center[2])
    if seen and seen[wall] < 0.45 and item != "rug":
        edge = layout.sides[wall].offset
        x, z = {"left": (edge + depth / 2, z), "right": (edge - depth / 2, z), "back": (x, edge + depth / 2), "front": (x, edge - depth / 2)}[wall]
    sides = layout.sides
    if not (sides["left"].offset - 0.3 < x < sides["right"].offset + 0.3 and sides["back"].offset - 0.3 < z < sides["front"].offset + 0.3):
        return None
    return {
        "id": new_id("obj"), "catalogItemId": item, "label": f.label, "center": px(x, z), "turn": round(turn, 4),
        "size": {"width": round(width * PPM, 2), "height": round(height * PPM, 2), "depth": round(depth * PPM, 2)}, "confidence": round(min(cap, 0.8 * f.score), 2),
    }


def topdown(layout: Layout, room_pts: np.ndarray, colors: np.ndarray, w: int, h: int) -> np.ndarray:
    """What was seen, from above: the backdrop to correct the room against."""
    img = np.full((h, w, 3), (26, 33, 35), np.uint8)
    x0, z0 = layout.sides["left"].offset - MARGIN, layout.sides["back"].offset - MARGIN
    y = room_pts[:, 1] - layout.floor
    ok = (y > -0.15) & (y < 2.1)
    u, v = ((room_pts[ok, 0] - x0) * PPM).astype(int), ((room_pts[ok, 2] - z0) * PPM).astype(int)
    inside = (u >= 0) & (v >= 0) & (u < w) & (v < h)
    order = np.argsort(y[ok][inside])
    img[v[inside][order], u[inside][order]] = colors[ok][inside][order]
    filled = (img != (26, 33, 35)).any(axis=2).astype(np.uint8)
    spread = cv2.dilate(img, np.ones((3, 3), np.uint8))
    near = (cv2.dilate(filled, np.ones((3, 3), np.uint8)) > 0) & (filled == 0)
    img[near] = spread[near]
    return img
