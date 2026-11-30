"""Compares detected plans with known ones. Usage: python -m planform_recon.plan.evaluate [report.md]"""

import math
import sys
import tempfile
from dataclasses import dataclass, field

import numpy as np

from .synthetic import PLANS, Style, Truth, random_case, render, write_dxf
from .types import Plan
from .vectorize import vectorize_dxf, vectorize_raster

CASES: dict[str, Style] = {
    "clean, 100 px/m": Style(),
    "clean, 50 px/m": Style(ppm=50, line=1),
    "clean, 200 px/m": Style(ppm=200, line=3),
    "outlined walls": Style(hollow=True),
    "outlined, 180 px/m": Style(ppm=180, hollow=True, line=3),
    "rotated 2.3 degrees": Style(angle=2.3),
    "rotated -4 degrees": Style(angle=-4.0),
    "scan: blur, noise, shading": Style(blur=1.0, noise=10, shading=True, jpeg=75),
    "scan, rotated, 70 px/m": Style(ppm=70, blur=.8, noise=8, shading=True, jpeg=70, angle=1.4),
    "light on dark": Style(invert=True),
    "heavy glazing": Style(glazing=True),
    "heavy glazing, small": Style(glazing=True, ppm=60),
}


@dataclass
class Score:
    walls: int = 0
    found: int = 0
    extra: int = 0
    length_err_cm: list[float] = field(default_factory=list)
    thickness_err_cm: list[float] = field(default_factory=list)
    position_err_cm: list[float] = field(default_factory=list)
    openings: int = 0
    openings_found: int = 0
    kind_right: int = 0
    openings_extra: int = 0
    width_err_cm: list[float] = field(default_factory=list)


def _cross(u, v) -> float:
    return abs(float(u[0] * v[1] - u[1] * v[0]))


def _continuous(t: Truth) -> list[tuple[np.ndarray, np.ndarray, float, list[int]]]:
    """True walls that continue each other in one line are one wall to anyone looking at the drawing."""
    out = [(np.array(a, float), np.array(b, float), th, [i]) for i, (a, b, th) in enumerate(t.walls)]
    merged = True
    while merged:
        merged = False
        for i in range(len(out)):
            for j in range(i + 1, len(out)):
                (a, b, th, n), (c, e, th2, m) = out[i], out[j]
                u = (b - a) / np.hypot(*(b - a))
                v = (e - c) / np.hypot(*(e - c))
                if th != th2 or _cross(u, v) > 0.01 or max(_cross(u, c - a), _cross(u, e - a)) > 0.02:
                    continue
                s = sorted([float((c - a) @ u), float((e - a) @ u)])
                L = float((b - a) @ u)
                if s[0] > L + 0.02 or s[1] < -0.02:
                    continue
                lo, hi = min(0.0, s[0]), max(L, s[1])
                out[i] = (a + u * lo, a + u * hi, th, n + m)
                del out[j]
                merged = True
                break
            if merged:
                break
    return out


def compare(t: Truth, plan: Plan, to_m) -> Score:
    """to_m maps plan pixels to metres. Detected walls are matched to true ones by overlap along the same line."""
    true_walls = _continuous(t)
    s = Score(walls=len(true_walls), openings=len(t.openings))
    det = [(np.array(to_m(*w.start)), np.array(to_m(*w.end)), w) for w in plan.walls]
    scale = math.dist(to_m(0, 0), to_m(100, 0)) / 100
    used: set[int] = set()
    for a, b, th, _members in true_walls:
        L = float(np.hypot(*(b - a)))
        u = (b - a) / L
        best = None
        for j, (p, q, _w) in enumerate(det):
            if j in used:
                continue
            away = max(_cross(u, p - a), _cross(u, q - a))
            if away > 0.15:
                continue
            s0, s1 = sorted((float((p - a) @ u), float((q - a) @ u)))
            overlap = (min(L, s1) - max(0, s0)) / max(L, s1 - s0)
            if overlap > 0.6 and (best is None or overlap > best[0]):
                best = (overlap, j, away, s0, s1)
        if best is None:
            continue
        _, j, away, s0, s1 = best
        used.add(j)
        s.found += 1
        s.length_err_cm.append(abs((s1 - s0) - L) * 100)
        s.position_err_cm.append(away * 100)
        s.thickness_err_cm.append(abs(det[j][2].thickness * scale - th) * 100)
    s.extra = len(det) - len(used)

    taken: set[tuple[int, int]] = set()
    for i, kind, off, width in t.openings:
        a, b = np.array(t.walls[i][0]), np.array(t.walls[i][1])
        c = a + (b - a) / np.hypot(*(b - a)) * off
        for j, (p, q, w) in enumerate(det):
            for n, o in enumerate(w.openings):
                oc = p + (q - p) / max(1e-9, np.hypot(*(q - p))) * o.offset * scale
                if (j, n) not in taken and float(np.hypot(*(oc - c))) < 0.25:
                    taken.add((j, n))
                    s.openings_found += 1
                    s.kind_right += o.kind == kind
                    s.width_err_cm.append(abs(o.width * scale - width) * 100)
                    break
            else:
                continue
            break
    s.openings_extra = sum(len(w.openings) for w in plan.walls) - len(taken)
    return s


def run_raster(t: Truth, style: Style) -> Score:
    img, to_px = render(t, style)
    plan, out, angle = vectorize_raster(img)
    # Undo what the pipeline did to the image, then what the drawing did to metres.
    f = max(out.shape[:2]) / max(img.shape[:2]) if angle == 0 else None
    if f is None:
        from .prepare import normalise_size
        n = normalise_size(img)
        f = n.shape[1] / img.shape[1]
        h, w = n.shape[:2]
        th = math.radians(angle)
        c, sn = math.cos(th), math.sin(th)
        oh, ow = out.shape[:2]

        def back(x, y):
            # cv2 rotation in pixel-centre coordinates, inverted
            dx, dy = x - .5 - ow / 2, y - .5 - oh / 2
            return (c * dx - sn * dy + w / 2 + .5) / f, (sn * dx + c * dy + h / 2 + .5) / f
    else:
        def back(x, y):
            return x / f, y / f
    o, ex, ey = to_px(0, 0), to_px(1, 0), to_px(0, 1)
    A = np.array([[ex[0] - o[0], ey[0] - o[0]], [ex[1] - o[1], ey[1] - o[1]]])
    inv = np.linalg.inv(A)

    def to_m(x, y):
        bx, by = back(x, y)
        v = inv @ np.array([bx - o[0], by - o[1]])
        return float(v[0]), float(v[1])
    return compare(t, plan, to_m)


def run_dxf(t: Truth, layers: bool) -> Score:
    with tempfile.TemporaryDirectory() as d:
        write_dxf(t, f"{d}/p.dxf", layers)
        plan, image, cal = vectorize_dxf(f"{d}/p.dxf")
    k = cal["distanceMeters"] / (cal["pointB"][0] - cal["pointA"][0])
    xs = [w[0][0] - w[2] / 2 for w in t.walls] + [w[1][0] - w[2] / 2 for w in t.walls]
    ys = [p[1] - w[2] / 2 for w in t.walls for p in w[:2]]
    x0 = min(xs)
    # The drawing's extents include door swings, so anchor on the outer wall.
    left = min((min(w.start[0], w.end[0]) for w in plan.walls), default=0)
    top = min((min(w.start[1], w.end[1]) for w in plan.walls), default=0)
    wx, wy = min(p[0] for w in t.walls for p in w[:2]), min(p[1] for w in t.walls for p in w[:2])
    del xs, ys, x0
    return compare(t, plan, lambda x, y: ((x - left) * k + wx, (y - top) * k + wy))


def merge(scores: list[Score]) -> Score:
    m = Score()
    for s in scores:
        for k, v in vars(s).items():
            setattr(m, k, getattr(m, k) + v)
    return m


def _q(v: list[float], q: float) -> str:
    return f"{np.percentile(v, q):.1f}" if v else "n/a"


# Seeds 1000 to 1039 were used while developing. These were not looked at until the pipeline was finished.
HELD_OUT = range(5000, 5060)


def held_out(seeds=HELD_OUT) -> dict[str, Score]:
    groups: dict[str, list[Score]] = {"Held out, filled walls": [], "Held out, outlined walls": []}
    for seed in seeds:
        t, st = random_case(seed)
        groups["Held out, outlined walls" if st.hollow else "Held out, filled walls"].append(run_raster(t, st))
    return {k: merge(v) for k, v in groups.items()}


def report() -> str:
    rows = {name: merge([run_raster(t, st) for t in PLANS.values()]) for name, st in CASES.items()}
    rows["DXF, wall layers"] = merge([run_dxf(t, True) for t in PLANS.values()])
    rows |= held_out()
    rows |= {f"{k}, second set": v for k, v in held_out(range(9000, 9060)).items()}
    rows["DXF, one layer"] = merge([run_dxf(t, False) for t in PLANS.values()])
    out = [
        "| Case | Walls found | False walls | Length error cm, median / 95% / max | Position error cm, median / max | Thickness error cm, median / max | Openings found | Kind right | False openings | Opening width error cm, median / max |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for name, s in rows.items():
        out.append(
            f"| {name} | {s.found}/{s.walls} | {s.extra} | {_q(s.length_err_cm, 50)} / {_q(s.length_err_cm, 95)} / {_q(s.length_err_cm, 100)} "
            f"| {_q(s.position_err_cm, 50)} / {_q(s.position_err_cm, 100)} | {_q(s.thickness_err_cm, 50)} / {_q(s.thickness_err_cm, 100)} "
            f"| {s.openings_found}/{s.openings} | {s.kind_right}/{s.openings_found} | {s.openings_extra} | {_q(s.width_err_cm, 50)} / {_q(s.width_err_cm, 100)} |",
        )
    return "\n".join(out)


if __name__ == "__main__":
    text = report()
    if len(sys.argv) > 1:
        with open(sys.argv[1], "w", encoding="utf-8") as f:
            f.write(text + "\n")
    print(text)
