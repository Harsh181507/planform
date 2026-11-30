"""Draws plans whose walls, doors and windows are known exactly, for tests and for the accuracy report.

Synthetic drawings are cleaner than real ones. Results on them are an upper bound, not a promise.
"""

import math
from dataclasses import dataclass, field

import cv2
import numpy as np


@dataclass
class Truth:
    """Metres. Walls are centrelines (start, end, thickness). Openings are (wall index, kind, offset, width)."""
    walls: list[tuple[tuple[float, float], tuple[float, float], float]]
    openings: list[tuple[int, str, float, float]] = field(default_factory=list)
    rooms: int = 0


TWO_BED = Truth(
    walls=[
        ((0, 0), (10.4, 0), .24), ((10.4, 0), (10.4, 7.2), .24), ((10.4, 7.2), (0, 7.2), .24), ((0, 7.2), (0, 0), .24),
        ((6.2, 0), (6.2, 4.1), .12), ((6.2, 4.1), (10.4, 4.1), .12), ((3.1, 4.8), (3.1, 7.2), .12), ((0, 4.8), (3.1, 4.8), .12),
        ((7.4, 4.1), (7.4, 7.2), .12),
    ],
    openings=[
        (0, "window", 1.8, 2.2), (0, "window", 4.6, 1.4), (0, "window", 8.3, 2.0), (1, "window", 2.1, 1.4), (1, "window", 5.7, 1.0),
        (2, "door", 4.8, 1.0), (3, "window", 1.2, .8), (3, "window", 5.0, 1.8),
        (4, "door", 3.2, .9), (6, "door", 1.3, .8), (8, "door", 1.2, .9),
    ],
    rooms=4,
)

STUDIO = Truth(
    walls=[
        ((0, 0), (6.0, 0), .20), ((6.0, 0), (6.0, 5.0), .20), ((6.0, 5.0), (0, 5.0), .20), ((0, 5.0), (0, 0), .20),
        ((4.0, 0), (4.0, 2.2), .10), ((4.0, 2.2), (6.0, 2.2), .10),
    ],
    openings=[(2, "door", 4.6, .9), (0, "window", 1.9, 1.8), (3, "window", 2.6, 1.2), (4, "door", 1.2, .8), (1, "window", 1.1, .6)],
    rooms=2,
)

FAMILY = Truth(
    walls=[
        ((0, 0), (14, 0), .30), ((14, 0), (14, 9), .30), ((14, 9), (0, 9), .30), ((0, 9), (0, 0), .30),
        ((5, 0), (5, 9), .15), ((9.5, 0), (9.5, 9), .15), ((0, 4.2), (5, 4.2), .10), ((9.5, 3.4), (14, 3.4), .10), ((9.5, 6.2), (14, 6.2), .10),
        ((5, 5.4), (9.5, 5.4), .10),
    ],
    openings=[
        (0, "window", 2.5, 1.8), (0, "window", 7.2, 2.4), (0, "window", 11.8, 1.6), (1, "window", 1.7, 1.2), (1, "window", 4.8, 1.4), (1, "window", 7.6, 1.2),
        (2, "door", 6.8, 1.1), (2, "window", 11.6, 2.0), (3, "window", 2.4, 1.6), (3, "window", 6.8, 1.6),
        (4, "door", 2.0, .9), (4, "door", 7.2, .9), (5, "door", 1.8, .8), (5, "door", 4.8, .8), (5, "door", 7.6, .8), (9, "door", 2.2, .9),
    ],
    rooms=7,
)

ANGLED = Truth(
    walls=[
        ((0, 0), (7, 0), .24), ((7, 0), (9, 2), .24), ((9, 2), (9, 6), .24), ((9, 6), (0, 6), .24), ((0, 6), (0, 0), .24), ((4.5, 0), (4.5, 6), .12),
    ],
    openings=[(3, "door", 2.4, 1.0), (5, "door", 4.2, .9), (4, "window", 3.0, 1.6)],
    rooms=2,
)

PLANS = {"two-bed": TWO_BED, "studio": STUDIO, "family": FAMILY, "angled": ANGLED}
MARGIN_M = 1.6


@dataclass
class Style:
    ppm: float = 100.0  # pixels per metre
    hollow: bool = False
    line: int = 2
    clutter: bool = True
    angle: float = 0.0
    noise: float = 0.0
    blur: float = 0.0
    shading: bool = False
    invert: bool = False
    jpeg: int | None = None
    window_lines: int = 3
    leaf: bool = True
    glazing: bool = False  # windows as one heavy line, with a mullion in wide ones
    border: bool = False
    stairs: bool = False


SS = 8  # drawn large and reduced, so edges fall at true sub-pixel positions


def render(t: Truth, s: Style) -> tuple[np.ndarray, "callable"]:
    """Returns the image and a function from metres to pixel coordinates in it."""
    xs = [p[0] for w in t.walls for p in w[:2]]
    ys = [p[1] for w in t.walls for p in w[:2]]
    ppm = s.ppm
    x0, y0 = min(xs) - MARGIN_M, min(ys) - MARGIN_M
    W, H = round((max(xs) - x0 + MARGIN_M) * ppm), round((max(ys) - y0 + MARGIN_M) * ppm)
    k = SS if W * H * SS * SS < 6e8 else 4
    big = np.full((H * k, W * k), 255, np.uint8)

    def P(x, y):
        return (x - x0) * ppm * k, (y - y0) * ppm * k

    def poly(points, color):
        cv2.fillPoly(big, [np.round((np.array(points) - 0.5) * 16).astype(np.int32)], color, cv2.LINE_8, 4)

    def line(a, b, color=0, width=None):
        a, b = np.array(a), np.array(b)
        d = b - a
        n = float(np.hypot(*d)) or 1.0
        u = d / n
        v = np.array([-u[1], u[0]]) * (width or s.line) * k / 2
        poly([a + v, b + v, b - v, a - v], color)

    def quad(i, d0, d1, shrink=0.0, extend=0.0):
        (ax, ay), (bx, by), th = t.walls[i]
        L = math.dist((ax, ay), (bx, by))
        ux, uy = (bx - ax) / L, (by - ay) / L
        h = th / 2 - shrink
        c = []
        for d, side in ((d0 - extend, 1), (d1 + extend, 1), (d1 + extend, -1), (d0 - extend, -1)):
            c.append(P(ax + ux * d - uy * h * side, ay + uy * d + ux * h * side))
        return c

    def caps(i):
        (a, b, _th) = t.walls[i]
        # Square corners: run out by half the thickest wall that meets this end.
        def cap(p):
            return max((w[2] / 2 for j, w in enumerate(t.walls) if j != i and p in (w[0], w[1])), default=0.0)
        return cap(a), cap(b)

    def all_walls(shrink, color):
        for i, (a, b, _th) in enumerate(t.walls):
            L = math.dist(a, b)
            ca, cb = caps(i)
            c = quad(i, -max(0, ca - shrink), L + max(0, cb - shrink), shrink)
            poly(c, color)

    lw_m = s.line / ppm
    if s.hollow:
        all_walls(-lw_m / 2, 0)
        all_walls(lw_m / 2, 255)
    else:
        all_walls(0.0, 0)

    for i, kind, off, width in t.openings:
        (ax, ay), (bx, by), th = t.walls[i]
        L = math.dist((ax, ay), (bx, by))
        ux, uy = (bx - ax) / L, (by - ay) / L
        d0, d1 = off - width / 2, off + width / 2
        e = 1.5 * lw_m if s.hollow else 0.5 / ppm
        poly(quad(i, d0, d1, -e), 255)
        if s.hollow:
            for d in (d0, d1):
                q = quad(i, d, d)
                line(q[0], q[3])
        if kind == "window" and s.glazing:
            for f in (-.5, .5):
                line(P(ax + ux * d0 - uy * f * th, ay + uy * d0 + ux * f * th), P(ax + ux * d1 - uy * f * th, ay + uy * d1 + ux * f * th), 150)
            line(P(ax + ux * d0, ay + uy * d0), P(ax + ux * d1, ay + uy * d1), 0, max(s.line * 2.5, th * ppm * 0.4))
            if width > 1.5:
                poly(quad(i, off - .04, off + .04), 60)
        elif kind == "window":
            for f in np.linspace(-.5, .5, s.window_lines):
                off_n = f * th
                line(P(ax + ux * d0 - uy * off_n, ay + uy * d0 + ux * off_n), P(ax + ux * d1 - uy * off_n, ay + uy * d1 + ux * off_n))
        elif kind == "door":
            side = 1 if i % 2 else -1
            hx, hy = ax + ux * d0, ay + uy * d0
            nx, ny = -uy * side, ux * side
            if s.leaf:
                line(P(hx, hy), P(hx + nx * width, hy + ny * width))
            prev = None
            for deg in np.linspace(0, 90, 60):
                r = math.radians(deg)
                q = P(hx + width * (ux * math.cos(r) + nx * math.sin(r)), hy + width * (uy * math.cos(r) + ny * math.sin(r)))
                if prev is not None:
                    line(prev, q)
                prev = q

    if s.border:
        m = 0.25 * ppm * k
        c = [(m, m), (W * k - m, m), (W * k - m, H * k - m), (m, H * k - m)]
        for i in range(4):
            line(c[i], c[(i + 1) % 4], width=s.line * 3)
    if s.stairs:
        sx, sy = min(xs) + 0.35, max(ys) - 1.35
        for i in range(9):
            line(P(sx + i * .27, sy), P(sx + i * .27, sy + 1.0))
        line(P(sx, sy), P(sx + 8 * .27, sy))
        line(P(sx, sy + 1.0), P(sx + 8 * .27, sy + 1.0))
    if s.clutter:
        _clutter(big, t, P, line, ppm * k, s)
    img = cv2.resize(big, (W, H), interpolation=cv2.INTER_AREA)
    M = np.eye(3)
    if s.angle:
        m = cv2.getRotationMatrix2D((W / 2, H / 2), -s.angle, 1)
        img = cv2.warpAffine(img, m, (W, H), flags=cv2.INTER_CUBIC, borderValue=255)
        M[:2] = m
    rng = np.random.default_rng(7)
    out = img.astype(np.float32)
    if s.blur:
        out = cv2.GaussianBlur(out, (0, 0), s.blur)
    if s.shading:
        yy, xx = np.mgrid[0:H, 0:W]
        out *= (0.62 + 0.38 * (xx / W)) * (0.8 + 0.2 * (yy / H))
    if s.noise:
        out += rng.normal(0, s.noise, out.shape)
    out = np.clip(out, 0, 255).astype(np.uint8)
    if s.invert:
        out = 255 - out
    if s.jpeg:
        out = cv2.imdecode(cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, s.jpeg])[1], cv2.IMREAD_GRAYSCALE)

    def to_px(x, y):
        v = M @ np.array([(x - x0) * ppm, (y - y0) * ppm, 1.0])
        return float(v[0]), float(v[1])

    return cv2.cvtColor(out, cv2.COLOR_GRAY2RGB), to_px


def _clutter(big, t: Truth, P, line, ppm: float, s: Style) -> None:
    """Dimension strings, lettering and furniture: what a detector must not call a wall."""
    x1, y1 = t.walls[0][1]
    for a, b in (((0, -0.9), (x1, -0.9)),):
        line(P(*a), P(*b), width=max(1, s.line * 0.6))
        for p in (a, b):
            x, y = P(*p)
            line((x - .1 * ppm, y + .1 * ppm), (x + .1 * ppm, y - .1 * ppm))
    cv2.putText(big, f"{x1:.2f}", tuple(int(v) for v in P(x1 / 2, -1.0)), cv2.FONT_HERSHEY_SIMPLEX, ppm / 110, 0, max(1, int(ppm / 60)), cv2.LINE_AA)
    cv2.putText(big, "PLAN", tuple(int(v) for v in P(0, -1.15)), cv2.FONT_HERSHEY_DUPLEX, ppm / 70, 0, max(1, int(ppm / 22)), cv2.LINE_AA)

    def rect(x, y, w, h):
        c = [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)]
        for i in range(4):
            line(c[i], c[(i + 1) % 4])

    def clear(x, y, w, h) -> bool:
        # Furniture stands in rooms. It does not cross walls or stand in door swings.
        for a, b, th in t.walls:
            m = th / 2 + .95
            if min(a[0], b[0]) - m < x + w and x < max(a[0], b[0]) + m and min(a[1], b[1]) - m < y + h and y < max(a[1], b[1]) + m:
                return False
        return True

    xs = [p[0] for w in t.walls for p in w[:2]]
    ys = [p[1] for w in t.walls for p in w[:2]]
    spots = [(x, y) for x in np.arange(min(xs), max(xs), .25) for y in np.arange(min(ys), max(ys), .25)]
    bed = next(((x, y) for x, y in spots if clear(x, y, 1.6, 2.0)), None)
    if bed:
        bx, by = bed
        rect(bx, by, 1.6, 2.0)
        rect(bx + .1, by + .1, .6, .4)
        rect(bx + .9, by + .1, .6, .4)
        cv2.putText(big, "ROOM", tuple(int(v) for v in P(bx + .4, by + 1.4)), cv2.FONT_HERSHEY_SIMPLEX, ppm / 130, 0, max(1, int(ppm / 70)), cv2.LINE_AA)
    table = next(((x, y) for x, y in reversed(spots) if clear(x, y, .9, .9) and not (bed and abs(x - bed[0]) < 2 and abs(y - bed[1]) < 2.4)), None)
    if table:
        rect(*table, .9, .9)
        x, y = P(table[0] + .45, table[1] + .45)
        cv2.circle(big, (int(x), int(y)), int(.25 * ppm), 0, max(1, int(s.line * ppm / 100)), cv2.LINE_AA)


def write_dxf(t: Truth, path: str, layers: bool = True) -> None:
    """The same plan as CAD linework in millimetres: wall faces as closed outlines around each opening."""
    import ezdxf
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    doc = ezdxf.new(units=4)
    msp = doc.modelspace()
    wl, ol = ("A-WALL", "A-GLAZ") if layers else ("0", "0")

    def rect(i, d0, d1, grow=0.0, ext=0.0):
        (ax, ay), (bx, by), th = t.walls[i]
        L = math.dist((ax, ay), (bx, by))
        ux, uy = (bx - ax) / L, (by - ay) / L
        h = th / 2 + grow
        return Polygon([(ax + ux * d - uy * h * k, ay + uy * d + ux * h * k) for d, k in ((d0 - ext, 1), (d1 + ext, 1), (d1 + ext, -1), (d0 - ext, -1))])

    solid = []
    for i, (a, b, _th) in enumerate(t.walls):
        ext = max((w[2] / 2 for j, w in enumerate(t.walls) if j != i and (a in w[:2] or b in w[:2])), default=0.0)
        solid.append(rect(i, 0, math.dist(a, b), 0, ext))
    shape = unary_union(solid)
    for i, _k, off, w in t.openings:
        shape = shape.difference(rect(i, off - w / 2, off + w / 2, 0.001))
    mm = lambda pts: [(x * 1000, -y * 1000) for x, y in pts]  # noqa: E731  CAD Y points up
    for g in getattr(shape, "geoms", [shape]):
        for ring in (g.exterior, *g.interiors):
            msp.add_lwpolyline(mm(ring.coords), close=True, dxfattribs={"layer": wl})
    for i, kind, off, w in t.openings:
        (ax, ay), (bx, by), th = t.walls[i]
        L = math.dist((ax, ay), (bx, by))
        ux, uy = (bx - ax) / L, (by - ay) / L
        d0, d1 = off - w / 2, off + w / 2
        if kind == "window":
            for f in (-.5, 0, .5):
                n = f * th
                msp.add_line(*mm([(ax + ux * d0 - uy * n, ay + uy * d0 + ux * n), (ax + ux * d1 - uy * n, ay + uy * d1 + ux * n)]), dxfattribs={"layer": ol})
        else:
            side = 1 if i % 2 else -1
            hx, hy, nx, ny = ax + ux * d0, ay + uy * d0, -uy * side, ux * side
            msp.add_line(*mm([(hx, hy), (hx + nx * w, hy + ny * w)]), dxfattribs={"layer": ol})
            arc = [(hx + w * (ux * math.cos(r) + nx * math.sin(r)), hy + w * (uy * math.cos(r) + ny * math.sin(r))) for r in np.linspace(0, math.pi / 2, 40)]
            msp.add_lwpolyline(mm(arc), dxfattribs={"layer": ol})
    doc.saveas(path)


def random_case(seed: int) -> tuple[Truth, Style]:
    """A random plan in a random drawing style. Used only for the held-out report: nothing is tuned on these seeds."""
    r = np.random.default_rng(seed)
    W, H = round(float(r.uniform(6, 16)), 2), round(float(r.uniform(5, 11)), 2)
    outer = float(r.choice([.2, .24, .3, .36]))
    inner = float(r.choice([.1, .12, .15]))
    walls = [((0, 0), (W, 0), outer), ((W, 0), (W, H), outer), ((W, H), (0, H), outer), ((0, H), (0, 0), outer)]
    doors_on: list[int] = []

    def split(x0, y0, x1, y1, depth):
        w, h = x1 - x0, y1 - y0
        if depth == 0 or max(w, h) < 4.6 or (depth < 3 and r.random() < .15):
            return
        if w >= h:
            c = round(float(r.uniform(x0 + 2, x1 - 2)), 2)
            walls.append(((c, y0), (c, y1), inner))
            doors_on.append(len(walls) - 1)
            split(x0, y0, c, y1, depth - 1)
            split(c, y0, x1, y1, depth - 1)
        else:
            c = round(float(r.uniform(y0 + 2, y1 - 2)), 2)
            walls.append(((x0, c), (x1, c), inner))
            doors_on.append(len(walls) - 1)
            split(x0, y0, x1, c, depth - 1)
            split(x0, c, x1, y1, depth - 1)

    split(0, 0, W, H, 3)
    openings: list[tuple[int, str, float, float]] = []

    def joints_on(i):
        (ax, ay), (bx, by), _ = walls[i]
        out = []
        for j, (p, q, _t) in enumerate(walls):
            if j == i:
                continue
            for e in (p, q):
                if ax == bx and e[0] == ax and min(ay, by) <= e[1] <= max(ay, by):
                    out.append(abs(e[1] - ay))
                if ay == by and e[1] == ay and min(ax, bx) <= e[0] <= max(ax, bx):
                    out.append(abs(e[0] - ax))
        return out

    def place(i, kind, width, tries=30):
        a, b, _t = walls[i]
        L = math.dist(a, b)
        for _ in range(tries):
            lo, hi = width / 2 + outer, L - width / 2 - outer
            if hi <= lo:
                return
            o = round(float(r.uniform(lo, hi)), 2)
            if all(abs(o - j) > width / 2 + .35 for j in joints_on(i)) and all(k != i or abs(o - p) > (width + w) / 2 + .35 for k, _k, p, w in openings):
                openings.append((i, kind, o, width))
                return

    place(int(r.integers(0, 4)), "door", 1.0)
    for i in doors_on:
        place(i, "void" if r.random() < .12 else "door", float(r.choice([.7, .8, .9])))
    for i in range(4):
        for _ in range(int(r.integers(0, 4))):
            place(i, "window", float(r.choice([.6, .9, 1.2, 1.6, 2.1])))
    style = Style(
        ppm=float(r.uniform(55, 190)), hollow=bool(r.random() < .35), angle=float(r.choice([0, 0, 0, r.uniform(-5, 5)])),
        noise=float(r.choice([0, 0, 6, 12])), blur=float(r.choice([0, 0, .7, 1.2])), shading=bool(r.random() < .3), invert=bool(r.random() < .1),
        jpeg=int(r.integers(55, 95)) if r.random() < .5 else None, window_lines=int(r.choice([2, 3, 4])), leaf=bool(r.random() < .8),
        border=bool(r.random() < .3), stairs=bool(r.random() < .3),
    )
    style.line = max(1, round(style.ppm / 60))
    return Truth(walls, openings), style
