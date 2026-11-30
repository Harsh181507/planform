"""Fits a rectangular room to points with normals: gravity first, then floor and ceiling, then the two wall directions."""

from dataclasses import dataclass, field

import numpy as np

BIN = 0.04
MIN_PLANARITY = 0.3  # below this the fitted box explains too little to be called a room
SIDES = ("left", "right", "back", "front")  # min x, max x, min z, max z


@dataclass
class Side:
    offset: float
    observed: bool
    support: float  # share of the points facing this way that lie on it


@dataclass
class Layout:
    """axes rows are the room's X, up and Z in the input frame. Heights and offsets are along them."""
    axes: np.ndarray
    floor: float
    ceiling: float | None
    sides: dict[str, Side]
    planarity: float  # share of points within 8 cm of some fitted plane
    floor_seen: bool = True
    notes: list[str] = field(default_factory=list)

    def to_room(self, p: np.ndarray) -> np.ndarray:
        return p @ self.axes.T


def _unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v)


def gravity(normals: np.ndarray, weights: np.ndarray, prior: np.ndarray) -> np.ndarray:
    """Floors and ceilings are level, so their normals agree on which way is up."""
    up = _unit(prior)
    for limit in (35, 25, 15, 10, 7, 5):
        c = normals @ up
        ok = np.abs(c) > np.cos(np.radians(limit))
        if weights[ok].sum() < 0.02 * weights.sum():
            # Little level surface in view. Walls still say where up is: it is square to all of them.
            break
        s = np.sign(c[ok])[:, None] * normals[ok] * weights[ok][:, None]
        up = _unit(s.sum(axis=0))
    wall = np.abs(normals @ up) < np.sin(np.radians(12))
    if weights[wall].sum() > 0.15 * weights.sum():
        n, w = normals[wall], weights[wall]
        _, vec = np.linalg.eigh((n * w[:, None]).T @ n)
        square = vec[:, 0] * np.sign(vec[:, 0] @ up)
        if square @ up > np.cos(np.radians(8)):
            level = np.abs(normals @ up) > 0.95
            a = weights[level].sum()
            b = weights[wall].sum()
            up = _unit(up * a + square * b * 0.5)
    return up


def _peak(values: np.ndarray, weights: np.ndarray, beyond: float, far: bool, share: float) -> tuple[float, float] | None:
    """The outermost (or innermost) strong concentration past a limit, refined. Returns (position, supported weight)."""
    ok = values > beyond
    if not ok.any():
        return None
    v, w = values[ok], weights[ok]
    lo, hi = v.min(), v.max()
    # Padded, so that the smoothing has room and a peak can stand at either end.
    pad = 6 * BIN
    n = int((hi - lo + 2 * pad) / BIN) + 1
    if n > 20000:
        return None
    hist, edges = np.histogram(v, bins=n, range=(lo - pad, hi + pad), weights=w)
    k = np.exp(-0.5 * (np.arange(-4, 5) / 1.6) ** 2)
    s = np.convolve(hist, k / k.sum(), mode="same")
    strong = np.flatnonzero((s >= share * s.max()) & (s >= np.roll(s, 1)) & (s >= np.roll(s, -1)) & (s > 0))
    if strong.size == 0:
        return None
    i = strong[-1] if far else strong[0]
    c = (edges[i] + edges[i + 1]) / 2
    for r in (0.12, 0.08, 0.06):
        near = np.abs(v - c) < r
        if not near.any():
            break
        c = _wmedian(v[near], w[near])
    near = np.abs(v - c) < 0.1
    return float(c), float(w[near].sum())


def _wmedian(v: np.ndarray, w: np.ndarray) -> float:
    o = np.argsort(v)
    c = np.cumsum(w[o])
    return float(v[o][np.searchsorted(c, c[-1] / 2)])


def heading(normals: np.ndarray, weights: np.ndarray, up: np.ndarray) -> np.ndarray:
    """The horizontal direction that walls face, up to quarter turns. Returned as the axis closest to the first frame axis."""
    ref = np.array([1.0, 0, 0]) if abs(up[0]) < 0.8 else np.array([0, 0, 1.0])
    ex = _unit(ref - up * (ref @ up))
    ez = np.cross(ex, up)
    h = np.abs(normals @ up) < 0.3
    if weights[h].sum() <= 0:
        return ex
    a = np.arctan2(normals[h] @ ez, normals[h] @ ex) % (np.pi / 2)
    w = weights[h]
    hist, _ = np.histogram(a, bins=90, range=(0, np.pi / 2), weights=w)
    s = sum(np.roll(hist, k) for k in (-2, -1, 0, 1, 2))
    c = (np.argmax(s) + 0.5) * np.pi / 180
    for r in (8, 5, 3):
        d = (a - c + np.pi / 4) % (np.pi / 2) - np.pi / 4
        ok = np.abs(d) < np.radians(r)
        if ok.any():
            c += float(np.average(d[ok], weights=w[ok]))
    c = (c + np.pi / 4) % (np.pi / 2) - np.pi / 4
    return np.cos(c) * ex + np.sin(c) * ez


def fit(points: np.ndarray, normals: np.ndarray, weights: np.ndarray, up_prior: np.ndarray, cameras: np.ndarray) -> Layout | None:
    """Normals must point towards the camera that saw them. Scale must already be close to metres."""
    if len(points) < 200:
        return None
    up = gravity(normals, weights, up_prior)
    ex = heading(normals, weights, up)
    axes = np.vstack([ex, up, np.cross(ex, up)])
    p, n, cam = points @ axes.T, normals @ axes.T, cameras @ axes.T
    total = weights.sum()

    level_up = n[:, 1] > 0.9
    low = _peak(-p[level_up, 1], weights[level_up], -cam[:, 1].min(), True, 0.15) if level_up.any() else None
    notes = []
    if low and low[1] > 0.01 * total:
        floor = -low[0]
        floor_seen = True
    else:
        floor = float(min(np.percentile(p[:, 1], 1), cam[:, 1].min() - 1.0))
        floor_seen = False
        notes.append("floor")
    level_down = n[:, 1] < -0.9
    high = _peak(p[level_down, 1], weights[level_down], max(cam[:, 1].max(), floor + 1.8), True, 0.25) if level_down.any() else None
    ceiling = high[0] if high and high[1] > 0.005 * total and 1.9 < high[0] - floor < 6 else None

    tall = (p[:, 1] > floor + 0.25) & (p[:, 1] < (ceiling or floor + 3.2) - 0.05)
    sides: dict[str, Side] = {}
    for name, axis, sign in (("left", 0, -1), ("right", 0, 1), ("back", 2, -1), ("front", 2, 1)):
        facing = tall & (n[:, axis] * sign < -0.8)
        limit = (cam[:, axis] * sign).max()
        w = weights[facing]
        found = _peak(p[facing, axis] * sign, w, limit + 0.15, True, 0.25) if w.sum() > 0.004 * total else None
        if found and found[1] > 0.004 * total:
            sides[name] = Side(found[0] * sign, True, min(1.0, found[1] / max(w.sum(), 1e-9)))
        else:
            # Nothing seen that way: at least as far as the cameras and the floor that is visible.
            on_floor = np.abs(p[:, 1] - floor) < 0.1
            reach = float(np.percentile(p[on_floor, axis] * sign, 97)) if on_floor.sum() > 50 else limit
            sides[name] = Side(max(reach, limit + 0.5) * sign, False, 0.0)
    if sides["right"].offset - sides["left"].offset < 0.8 or sides["front"].offset - sides["back"].offset < 0.8:
        return None

    d = np.abs(p[:, 1] - floor)
    for name, axis in (("left", 0), ("right", 0), ("back", 2), ("front", 2)):
        if sides[name].observed:
            d = np.minimum(d, np.abs(p[:, axis] - sides[name].offset))
    if ceiling is not None:
        d = np.minimum(d, np.abs(p[:, 1] - ceiling))
    return Layout(axes, floor, ceiling, sides, float(weights[d < 0.08].sum() / total), floor_seen, notes)
