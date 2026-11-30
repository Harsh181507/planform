"""One photograph: an approximate room."""

from collections.abc import Callable

import cv2
import numpy as np

from ..contract import TaskError
from ..inference import registry
from . import layout as lay
from . import mesh, room
from .camera import NOMINAL_CAMERA_HEIGHT, Camera
from .cloud import normals_from_grid, resize_to, smooth_depth, surface_weight

Report = Callable[[str, float, str], None]
WORK = 400
MAX_INPUT = 1600
CAP = 0.65
UP = np.array([0.0, -1.0, 0.0])


def see(rgb: np.ndarray) -> list[dict]:
    """Detections with masks. Empty when those engines are not installed: the room itself does not need them."""
    if not registry.available("detector"):
        return []
    items = [d for d in registry.get("detector").detect(rgb) if _plausible(d, rgb.shape)]
    boxes = [d["box"] for d in items]
    masks = registry.get("segmenter").masks(rgb, boxes) if registry.available("segmenter") else [None] * len(items)
    for d, m in zip(items, masks):
        if m is None or m.sum() < 30:
            m = np.zeros(rgb.shape[:2], bool)
            x0, y0, x1, y1 = (int(v) for v in d["box"])
            m[max(0, y0):y1, max(0, x0):x1] = True
        d["mask"] = m
    return items


def _plausible(d: dict, shape) -> bool:
    x0, y0, x1, y1 = d["box"]
    share = (x1 - x0) * (y1 - y0) / (shape[0] * shape[1])
    return 0.0008 < share < 0.75 and d["label"] != "curtain"


def points_of(depth: np.ndarray, cam: Camera, scale: float, hide: np.ndarray | None):
    h, w = depth.shape
    P = cam.rays(w, h, scale) * depth[..., None]
    n, ok = normals_from_grid(P)
    use = ok if hide is None else ok & ~hide
    return P, n, ok, use


def fit_metric(depth: np.ndarray, cam: Camera, scale: float, hide) -> tuple[lay.Layout | None, tuple]:
    P, n, ok, use = points_of(smooth_depth(depth), cam, scale, hide)
    w = surface_weight(P, n)
    return lay.fit(P[use], n[use], w[use], UP, np.zeros((1, 3))), (P, n, ok, use)


def solve_relative(disparity: np.ndarray, cam: Camera, scale: float, hide):
    """Relative depth has an unknown offset and scale. The offset that makes surfaces flattest is kept. The camera's height sets the scale."""
    d = (disparity - disparity.min()) / max(float(np.ptp(disparity)), 1e-6)
    best = None
    for b in (0.04, 0.07, 0.11, 0.16, 0.23, 0.33, 0.48, 0.7, 1.0, 1.5):
        z = 1.0 / (d + b)
        z = z / np.median(z) * 2.5
        l, parts = fit_metric(z, cam, scale, hide)
        if l is None or not l.floor_seen:
            continue
        k = NOMINAL_CAMERA_HEIGHT / max(-l.floor, 0.05)
        if not 0.15 < k < 7:
            continue
        l2, parts2 = fit_metric(z * k, cam, scale, hide)
        if l2 is not None and (best is None or l2.planarity > best[0].planarity):
            best = l2, parts2
    return best if best else (None, None)


def run(rgb: np.ndarray, cam: Camera, report: Report) -> tuple[dict, np.ndarray, bytes]:
    """Returns the draft, its backdrop and the photographed surfaces."""
    if max(rgb.shape[:2]) > MAX_INPUT:
        small, s = resize_to(rgb, MAX_INPUT)
        rgb, cam = small, Camera(cam.f * s, cam.cx * s, cam.cy * s, cam.known)
    report("SEGMENTING", 15, "Looking for doors, windows and furniture")
    items = see(rgb)
    registry.release("detector")
    registry.release("segmenter")
    report("RECONSTRUCTING", 50, "Estimating depth")
    engine = registry.get("depth")
    raw = engine.estimate(rgb)
    metric = engine.metric
    registry.release("depth")
    report("RECONSTRUCTING", 70, "Fitting the room")
    d, scale = resize_to(raw, WORK)
    size = d.shape[1], d.shape[0]
    hide = np.zeros(d.shape, bool)
    for it in items:
        # A rug is as flat as the floor. Openings show what lies beyond the wall.
        if it["label"] != "rug":
            hide |= cv2.dilate(cv2.resize(it["mask"].astype(np.uint8), size, interpolation=cv2.INTER_NEAREST), np.ones((3, 3), np.uint8)) > 0
    if hide.mean() > 0.85:
        hide[:] = False
    l, parts = fit_metric(d, cam, scale, hide) if metric else solve_relative(d, cam, scale, hide)
    if l is None or l.planarity < lay.MIN_PLANARITY or not any(s.observed for s in l.sides.values()):
        raise TaskError("NO_ROOM", "No room could be made out. Photograph a corner of the room, level, with floor and two walls in view.")
    P, n, ok, use = parts
    small = cv2.resize(rgb, size, interpolation=cv2.INTER_AREA)
    pts, cols = P[ok], small[ok]
    rp = l.to_room(pts)

    report("GENERATING_GEOMETRY", 82, "Placing what was seen")
    found: list[room.Found] = []
    for it in items:
        m = cv2.resize(it["mask"].astype(np.uint8), size, interpolation=cv2.INTER_NEAREST) > 0
        if it["label"] in ("door", "window"):
            ys, xs = np.nonzero(m)
            if len(xs) < 10:
                continue
            pick = np.linspace(0, len(xs) - 1, min(400, len(xs))).astype(int)
            f = room.opening_on_wall(l, np.zeros(3), np.array([cam.ray((xs[i] + 0.5) / scale, (ys[i] + 0.5) / scale) for i in pick]), it["label"], it["score"])
        else:
            core = cv2.erode(m.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
            f = room.object_box(l, P[core & ok], it["label"], it["score"])
        if f:
            found.append(f)
    colors = room.surface_colors(l, l.to_room(P[use]), small[use])
    stats = {"images": 1, "registered": 1, "reprojectionErrorPx": None, "points": int(len(pts)), "planarity": round(l.planarity, 3)}
    draft = room.build_draft(l, room.settle(room.merge(found)), colors, CAP, "photo-single", stats, "metric-model" if metric else "camera-height")
    _warn(draft, l, cam, metric)
    report("EXPORTING", 92, "Saving the room")
    back = room.topdown(l, rp, cols, draft["imageWidth"], draft["imageHeight"])
    return draft, back, mesh.textured(P, ok, rgb, l)


def _warn(draft: dict, l: lay.Layout, cam: Camera, metric: bool) -> None:
    w = draft["warnings"]
    w.append({"code": "APPROXIMATE", "message": "One photo gives an approximate room. Sizes are estimates until you mark a distance you have measured."})
    unseen = [n for n, s in l.sides.items() if not s.observed]
    if unseen:
        w.append({"code": "UNSEEN_WALLS", "message": f"{len(unseen)} of 4 walls are not in the photo and were assumed. They are marked for checking."})
    if not cam.known:
        w.append({"code": "NO_FOCAL_LENGTH", "message": "The photo does not say which lens was used, so a typical phone lens was assumed."})
    if not metric:
        w.append({"code": "CAMERA_HEIGHT", "message": "The size assumes that the camera was held 1.5 m above the floor."})
    if not l.floor_seen:
        w.append({"code": "NO_FLOOR", "message": "The floor is not clearly visible, so heights are guesses."})
    if l.ceiling is None:
        w.append({"code": "NO_CEILING", "message": "The ceiling is not visible. The assumed wall height is used."})
    if l.planarity < 0.45:
        w.append({"code": "UNSURE", "message": "The surfaces found fit a simple rectangular room poorly. Check everything."})
