"""Topology: make centrelines meet, then find what fills the gaps between collinear walls."""

import math

import cv2
import numpy as np

from .types import Opening, Wall

MIN_ARC = 0.78


THIN = 0.62  # of the walls on either side


def split_panels(walls: list[Wall], outer: float) -> tuple[list[Wall], list[Wall]]:
    """Separates glazing and sliding panels from walls.

    Windows are often drawn as one heavy line in the gap. It is much thinner than the walls that continue on both sides of it.
    """
    panels: list[Wall] = []
    for b in walls:
        thick = [w for w in walls if w is not b and w.thickness * THIN >= b.thickness]
        before = after = None
        ux, uy = b.direction
        for w in thick:
            c = abs(ux * w.direction[1] - uy * w.direction[0])
            if c < 0.05:
                away = abs((w.start[0] - b.start[0]) * uy - (w.start[1] - b.start[1]) * ux)
                if away > 0.5 * w.thickness + 1:
                    continue
                s = sorted((p[0] - b.start[0]) * ux + (p[1] - b.start[1]) * uy for p in (w.start, w.end))
            elif c > 0.95:
                # A wall across the end, as at a corner window.
                x = _meet(b, w)
                if x is None or _outside(x, w) > w.thickness:
                    continue
                m = (x[0] - b.start[0]) * ux + (x[1] - b.start[1]) * uy
                s = [m - w.thickness / 2, m + w.thickness / 2]
            else:
                continue
            slack = 0.5 * w.thickness
            if s[1] <= slack:
                if before is None or s[1] > before:
                    before = s[1]
            elif s[0] >= b.length - slack:
                if after is None or s[0] < after:
                    after = s[0]
        if before is None or after is None:
            continue
        if not -16 * outer < before or not after < b.length + 16 * outer or after - before > 24 * outer:
            continue
        if not _collinear_thick(b, thick):
            continue
        panels.append(b)
    ids = {id(p) for p in panels}
    return [w for w in walls if id(w) not in ids], panels


def _collinear_thick(b: Wall, thick: list[Wall]) -> bool:
    """At least one of the neighbours continues in the same line. Two crossing walls alone would make any thin partition a panel."""
    ux, uy = b.direction
    for w in thick:
        if abs(ux * w.direction[1] - uy * w.direction[0]) < 0.05 and abs((w.start[0] - b.start[0]) * uy - (w.start[1] - b.start[1]) * ux) <= 0.5 * w.thickness + 1:
            s = [(p[0] - b.start[0]) * ux + (p[1] - b.start[1]) * uy for p in (w.start, w.end)]
            if max(s) > -8 * w.thickness and min(s) < b.length + 8 * w.thickness:
                return True
    return False


def snap(walls: list[Wall], outer: float) -> None:
    """Extends or trims ends so that joined walls share an exact point on the other's centreline."""
    for _ in range(2):
        for w in walls:
            for end in ("start", "end"):
                p = getattr(w, end)
                best, best_d = None, math.inf
                for o in walls:
                    if o is w:
                        continue
                    x = _meet(w, o)
                    if x is None:
                        continue
                    # How far the end moves, and how far past the other's ends the meeting point lies.
                    move = math.dist(p, x)
                    over = _outside(x, o)
                    # At a shallow angle the faces meet further from the centrelines.
                    sine = max(0.35, abs(w.direction[0] * o.direction[1] - w.direction[1] * o.direction[0]))
                    reach = (o.thickness / 2 + max(3.0, 0.25 * outer)) / sine + (w.thickness / 2) * (1 / sine - 1)
                    if move <= reach and over <= w.thickness / 2 + max(3.0, 0.25 * outer) and move < best_d:
                        best, best_d = x, move
                if best is not None:
                    other = w.end if end == "start" else w.start
                    if math.dist(best, other) > 0.5:
                        move_end(w, end, best)


def move_end(w: Wall, end: str, to) -> None:
    """Openings keep their place on the drawing when the wall's start moves."""
    if end == "start":
        ux, uy = w.direction
        gained = (w.start[0] - to[0]) * ux + (w.start[1] - to[1]) * uy
        for o in w.openings:
            o.offset += gained
    setattr(w, end, to)


def _meet(a: Wall, b: Wall) -> tuple[float, float] | None:
    ax, ay = a.direction
    bx, by = b.direction
    det = ax * by - ay * bx
    if abs(det) < 0.2:
        return None
    qx, qy = b.start[0] - a.start[0], b.start[1] - a.start[1]
    t = (qx * by - qy * bx) / det
    x = (a.start[0] + ax * t, a.start[1] + ay * t)
    # Exactness matters: an axis-aligned wall must stay so.
    if a.axis == "h":
        x = (x[0], a.start[1])
    elif a.axis == "v":
        x = (a.start[0], x[1])
    if b.axis == "h" and a.axis != "h":
        x = (x[0], b.start[1])
    elif b.axis == "v" and a.axis != "v":
        x = (b.start[0], x[1])
    return x


def _outside(p, w: Wall) -> float:
    ux, uy = w.direction
    s = (p[0] - w.start[0]) * ux + (p[1] - w.start[1]) * uy
    return max(0.0, -s, s - w.length)


def merge_duplicates(walls: list[Wall]) -> list[Wall]:
    """Drops a wall that lies inside another one."""
    keep: list[Wall] = []
    for w in sorted(walls, key=lambda x: -x.length * x.thickness):
        inside = False
        for o in keep:
            ux, uy = o.direction
            if abs(w.direction[0] * uy - w.direction[1] * ux) > 0.15:
                continue
            away = max(abs((p[0] - o.start[0]) * uy - (p[1] - o.start[1]) * ux) for p in (w.start, w.end))
            if away < 0.5 * o.thickness and max(_outside(w.start, o), _outside(w.end, o)) < 0.5 * o.thickness:
                inside = True
        if not inside:
            keep.append(w)
    return keep


class Evidence:
    """Thin ink around walls, where door swings and window lines are drawn."""

    def __init__(self, ink: np.ndarray, wall_mask: np.ndarray, solid: np.ndarray, lw: float, panels: list[Wall] = ()):
        r = max(1, int(round(lw)))
        # Walls cover their own edge; what is left is linework.
        self.thin = ink & (cv2.dilate(wall_mask.astype(np.uint8), np.ones((2 * r + 1, 2 * r + 1), np.uint8)) == 0)
        self.raw = ink
        self.walls = wall_mask
        self.solid = solid
        self.panels = panels
        self.lw = lw
        self.near = cv2.dilate(self.thin.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0

    def _sample(self, img: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        xi, yi = np.floor(x).astype(int), np.floor(y).astype(int)
        ok = (xi >= 0) & (yi >= 0) & (xi < img.shape[1]) & (yi < img.shape[0])
        out = np.zeros(x.shape, bool)
        out[ok] = img[yi[ok], xi[ok]]
        return out

    def lines_along(self, a, b, thickness: float) -> int:
        """Number of separate lines running the whole way from a to b within the wall's thickness."""
        g = math.dist(a, b)
        ux, uy = (b[0] - a[0]) / g, (b[1] - a[1]) / g
        m = max(1.5, self.lw + 1)
        s = np.arange(m, g - m, 1.0)
        if s.size < 4:
            return 0
        half = thickness / 2 + self.lw + 1.5
        d = np.arange(-half, half + 0.5, 0.5)
        S, D = np.meshgrid(s, d)
        cover = self._sample(self.raw & ~self.walls, a[0] + ux * S - uy * D, a[1] + uy * S + ux * D).mean(axis=1)
        on = cover > 0.8
        return int(np.count_nonzero(np.diff(np.concatenate([[0], on.astype(int)])) == 1))

    def piers(self, a, b, thickness: float) -> list[tuple[float, float]]:
        """Stretches of the gap that are solid across the whole wall, as distances from a."""
        g = math.dist(a, b)
        ux, uy = (b[0] - a[0]) / g, (b[1] - a[1]) / g
        s = np.arange(0.5, g, 1.0)
        d = np.linspace(-0.42, 0.42, 9) * thickness
        S, D = np.meshgrid(s, d)
        on = self._sample(self.solid, a[0] + ux * S - uy * D, a[1] + uy * S + ux * D).mean(axis=0) > 0.85
        edge = np.diff(np.concatenate([[0], on.astype(int), [0]]))
        runs = zip(np.flatnonzero(edge == 1), np.flatnonzero(edge == -1))
        return [(float(p), float(q)) for p, q in runs if q - p >= 0.3 * thickness]

    def panel_share(self, a, b, thickness: float) -> float:
        """How much of the gap has a glazing or sliding panel in it."""
        g = math.dist(a, b)
        ux, uy = (b[0] - a[0]) / g, (b[1] - a[1]) / g
        covered = 0.0
        for p in self.panels:
            if abs(ux * p.direction[1] - uy * p.direction[0]) > 0.05 or abs((p.start[0] - a[0]) * uy - (p.start[1] - a[1]) * ux) > 0.6 * thickness:
                continue
            s = sorted((q[0] - a[0]) * ux + (q[1] - a[1]) * uy for q in (p.start, p.end))
            covered += max(0.0, min(g, s[1]) - max(0.0, s[0]))
        return covered / g

    def empty_between(self, a, b, thickness: float) -> bool:
        """No wall stands in the gap."""
        g = math.dist(a, b)
        ux, uy = (b[0] - a[0]) / g, (b[1] - a[1]) / g
        s = np.linspace(0.1 * g, 0.9 * g, 30)
        return not self._sample(self.walls, a[0] + ux * s, a[1] + uy * s).any()

    def door(self, a, b, thickness: float) -> tuple[float, str | None, str | None]:
        """Best quarter-circle swing in the gap: score, hinge end, side."""
        g = math.dist(a, b)
        u = np.array([(b[0] - a[0]) / g, (b[1] - a[1]) / g])
        # Left of travel from start to end, with Y down.
        left = np.array([u[1], -u[0]])
        ang = np.radians(np.arange(12, 79, 2.0))
        best: tuple[float, str | None, str | None] = (0.0, None, None)
        offsets = (0.0, thickness / 2, -thickness / 2, thickness / 4, -thickness / 4)

        def arc(origin, along, side, radius) -> float:
            # Inside the wall the arc would cross window lines, so only the part outside it counts.
            perp = np.abs((origin - np.array(a)) @ left + radius * np.sin(ang) * float(side @ left))
            ang_ = ang[perp > thickness / 2 + self.lw + 1.5]
            if ang_.size < 0.35 * ang.size:
                return 0.0
            x = origin[0] + radius * (np.cos(ang_) * along[0] + np.sin(ang_) * side[0])
            y = origin[1] + radius * (np.cos(ang_) * along[1] + np.sin(ang_) * side[1])
            return float(self._sample(self.near, x, y).mean())

        for side_name, side in (("left", left), ("right", -left)):
            halves: dict[str, float] = {"start": 0.0, "end": 0.0}
            for hinge, origin, along in (("start", np.array(a), u), ("end", np.array(b), -u)):
                for off in offsets:
                    o = origin + left * off
                    for r in np.arange(0.88 * g, 1.1 * g, 1.0):
                        sc = arc(o, along, side, r)
                        if sc > best[0]:
                            best = (sc, hinge, side_name)
                    for r in np.arange(0.44 * g, 0.55 * g, 1.0):
                        halves[hinge] = max(halves[hinge], arc(o, along, side, r))
            both = min(halves.values())
            if both >= MIN_ARC and both > best[0] + 0.05:
                best = (both, "both", side_name)
        return best


def fill_gap(ev: Evidence, a, b, thickness: float, outer: float, corner: bool, passages: bool) -> list[Opening] | None:
    """What fills the gap from a to b, as openings measured from a. None when the gap is not a wall at all."""
    g = math.dist(a, b)
    if g > 60 * outer:
        return None
    ux, uy = (b[0] - a[0]) / g, (b[1] - a[1]) / g
    marks = [0.0]
    for p, q in ev.piers(a, b, thickness):
        marks += [p, q]
    marks.append(g)
    # Panes of one window without a heavy line of their own still belong to it.
    window = ev.panel_share(a, b, thickness) > 0.2
    out = []
    for p, q in zip(marks[::2], marks[1::2]):
        if q - p < 0.4 * outer:
            continue
        o = classify(ev, (a[0] + ux * p, a[1] + uy * p), (a[0] + ux * q, a[1] + uy * q), thickness, outer, corner)
        if window and (o is None or o.kind == "void"):
            o = Opening("window", (q - p) / 2, q - p, 0.6, panel=True)
        if o is None or (o.kind == "void" and not passages):
            return None
        o.offset += p
        last = out[-1] if out else None
        if last and last.kind == o.kind == "window" and (o.offset - o.width / 2) - (last.offset + last.width / 2) <= 0.5 * thickness:
            # A mullion is part of its window. Anything wider is a pier.
            lo, hi = last.offset - last.width / 2, o.offset + o.width / 2
            out[-1] = Opening("window", (lo + hi) / 2, hi - lo, max(last.confidence, o.confidence), panel=last.panel or o.panel)
            continue
        out.append(o)
    return out


def classify(ev: Evidence, a, b, thickness: float, outer: float, corner: bool) -> Opening | None:
    g = math.dist(a, b)
    if g < 0.6 * outer:
        return None
    if g > 16 * outer:
        # Wider than any door. Only three lines that run the whole way make it a window: two could be an outlined wall.
        lines = 0 if corner else ev.lines_along(a, b, thickness)
        return Opening("window", g / 2, g, 0.8) if lines >= 3 else None
    glazed = ev.panel_share(a, b, thickness) > 0.35
    # Mullions between panes are solid, so a glazed gap need not be empty.
    if not glazed and not ev.empty_between(a, b, thickness):
        return None
    score, hinge, side = ev.door(a, b, thickness) if g <= 9 * outer else (0.0, None, None)
    if score >= MIN_ARC:
        return Opening("door", g / 2, g, round(min(0.97, 0.45 + 0.5 * score), 2), hinge, side)
    if glazed:
        return Opening("window", g / 2, g, 0.85, panel=True)
    lines = ev.lines_along(a, b, thickness)
    if lines >= 2:
        return Opening("window", g / 2, g, 0.9 if lines >= 3 else 0.82)
    if lines == 1:
        return Opening("window", g / 2, g, 0.5)
    # An unmarked gap may be an open passage. Wide ones, and those at corners, are more likely just open plan.
    if not corner and g <= 6 * outer:
        return Opening("void", g / 2, g, 0.4)
    return None


def bridge(walls: list[Wall], ev: Evidence, outer: float, passages: bool) -> list[Wall]:
    """Joins collinear walls across openings, so that an opening belongs to a continuous wall.

    Unmarked gaps are bridged only with passages=True, once pieces that belong to nothing are gone.
    """
    walls = list(walls)
    changed = True
    while changed:
        changed = False
        best = None
        for i, a in enumerate(walls):
            for b in walls[i + 1:]:
                gap = _collinear_gap(a, b)
                if gap is None:
                    continue
                p, q, g = gap
                if best is not None and g >= best[0]:
                    continue
                if _blocked(p, q, walls, a, b):
                    continue
                t = min(a.thickness, b.thickness)
                if g < 0.6 * outer:
                    # Too narrow to be an opening: a break in the drawing.
                    best = (g, a, b, p, q, [])
                    continue
                found = fill_gap(ev, p, q, t, outer, corner=False, passages=passages)
                if found is not None:
                    best = (g, a, b, p, q, found)
        if best is not None:
            _, a, b, p, q, o = best
            walls = [w for w in walls if w is not a and w is not b]
            walls.append(_join(a, b, p, q, o))
            changed = True
    if not passages:
        _bridge_corners(walls, ev, outer)
    return walls


def _collinear_gap(a: Wall, b: Wall):
    ux, uy = a.direction
    if abs(ux * b.direction[1] - uy * b.direction[0]) > 0.05:
        return None
    tol = max(2.0, 0.35 * min(a.thickness, b.thickness))
    for p in (b.start, b.end):
        if abs((p[0] - a.start[0]) * uy - (p[1] - a.start[1]) * ux) > tol:
            return None
    if not 0.45 < a.thickness / b.thickness < 2.2:
        return None
    s = sorted([((p[0] - a.start[0]) * ux + (p[1] - a.start[1]) * uy, p) for p in (b.start, b.end)], key=lambda v: v[0])
    L = a.length
    if s[0][0] >= L:
        return a.end, s[0][1], s[0][0] - L
    if s[1][0] <= 0:
        return s[1][1], a.start, -s[1][0]
    return None


def _blocked(p, q, walls: list[Wall], a: Wall, b: Wall) -> bool:
    """Another wall crosses the gap, or an end already meets a wall there."""
    g = math.dist(p, q)
    if g < 1e-6:
        return False
    ux, uy = (q[0] - p[0]) / g, (q[1] - p[1]) / g
    for w in walls:
        if w is a or w is b:
            continue
        d0 = (w.start[0] - p[0]) * -uy + (w.start[1] - p[1]) * ux
        d1 = (w.end[0] - p[0]) * -uy + (w.end[1] - p[1]) * ux
        near = w.thickness / 2 + 2
        if min(d0, d1) > near or max(d0, d1) < -near or abs(d1 - d0) < 1e-6:
            continue
        t = min(1.0, max(0.0, d0 / (d0 - d1)))
        x = w.start[0] + (w.end[0] - w.start[0]) * t, w.start[1] + (w.end[1] - w.start[1]) * t
        s = (x[0] - p[0]) * ux + (x[1] - p[1]) * uy
        if w.thickness < s < g - w.thickness:
            return True
    return False


def _join(a: Wall, b: Wall, p, q, found: list[Opening]) -> Wall:
    far = lambda w, near: w.end if math.dist(w.start, near) < math.dist(w.end, near) else w.start  # noqa: E731
    pa, pb = (p, q) if min(math.dist(p, a.start), math.dist(p, a.end)) < 1e-6 else (q, p)
    start, end = far(a, pa), far(b, pb)
    total = a.length + b.length
    thick = (a.thickness * a.length + b.thickness * b.length) / total
    if a.axis and a.axis == b.axis:
        # One centreline for the whole wall, weighted by how much of it each piece shows.
        i = 1 if a.axis == "h" else 0
        c = (a.start[i] * a.length + b.start[i] * b.length) / total
        start = (start[0], c) if i else (c, start[1])
        end = (end[0], c) if i else (c, end[1])
    w = Wall(start, end, thick, (a.confidence * a.length + b.confidence * b.length) / total)
    for piece in (a, b):
        for x in piece.openings:
            _place(w, x, piece.at(x.offset), same_way=_same_way(piece, w))
    g = math.dist(p, q) or 1.0
    for o in found:
        c = p[0] + (q[0] - p[0]) * o.offset / g, p[1] + (q[1] - p[1]) * o.offset / g
        _place(w, o, c, same_way=(q[0] - p[0]) * w.direction[0] + (q[1] - p[1]) * w.direction[1] > 0)
    w.openings.sort(key=lambda x: x.offset)
    return w


def _same_way(a: Wall, b: Wall) -> bool:
    return a.direction[0] * b.direction[0] + a.direction[1] * b.direction[1] > 0


def _place(w: Wall, o: Opening, center, same_way: bool) -> None:
    ux, uy = w.direction
    o.offset = (center[0] - w.start[0]) * ux + (center[1] - w.start[1]) * uy
    if not same_way:
        o.hinge = {"start": "end", "end": "start"}.get(o.hinge or "", o.hinge)
        o.side = {"left": "right", "right": "left"}.get(o.side or "", o.side)
    w.openings.append(o)


def _bridge_corners(walls: list[Wall], ev: Evidence, outer: float) -> None:
    """A wall end that faces another wall across a door or window."""
    for w in walls:
        for end in ("start", "end"):
            p = getattr(w, end)
            if any(o is not w and _touches(p, o) for o in walls):
                continue
            ux, uy = w.direction if end == "end" else (-w.direction[0], -w.direction[1])
            best = None
            for o in walls:
                if o is w:
                    continue
                x = _meet(w, o)
                if x is None or _outside(x, o) > 0.75 * w.thickness:
                    continue
                s = (x[0] - p[0]) * ux + (x[1] - p[1]) * uy
                if s > o.thickness / 2 and (best is None or s < best[0]):
                    best = (s, x, o)
            if best is None:
                continue
            s, x, o = best
            face = (x[0] - ux * o.thickness / 2, x[1] - uy * o.thickness / 2)
            g = s - o.thickness / 2
            if g < 0.6 * outer:
                move_end(w, end, x)
                continue
            found = fill_gap(ev, p, face, w.thickness, outer, corner=True, passages=False)
            if not found or any(v.kind == "window" and v.confidence < 0.6 for v in found):
                continue
            move_end(w, end, x)
            for v in found:
                c = p[0] + (face[0] - p[0]) * v.offset / g, p[1] + (face[1] - p[1]) * v.offset / g
                _place(w, v, c, same_way=end == "end")
            w.openings.sort(key=lambda v: v.offset)


def _touches(p, o: Wall) -> bool:
    ux, uy = o.direction
    away = abs((p[0] - o.start[0]) * uy - (p[1] - o.start[1]) * ux)
    return away <= o.thickness / 2 + 2 and _outside(p, o) <= o.thickness / 2 + 2


def settle_panels(walls: list[Wall]) -> None:
    """A panel with rooms on both sides is a sliding door, not a window."""
    for w in walls:
        for o in w.openings:
            if o.panel and not _faces_outside(w, o, walls):
                o.kind, o.confidence = "door", 0.5


def _faces_outside(w: Wall, o: Opening, walls: list[Wall]) -> bool:
    cx, cy = w.at(o.offset)
    ux, uy = w.direction
    for nx, ny in ((-uy, ux), (uy, -ux)):
        hit = False
        for v in walls:
            if v is w:
                continue
            vx, vy = v.end[0] - v.start[0], v.end[1] - v.start[1]
            det = nx * vy - ny * vx
            if abs(det) < 1e-9:
                continue
            qx, qy = v.start[0] - cx, v.start[1] - cy
            t, s = (qx * vy - qy * vx) / det, (qx * ny - qy * nx) / det
            if t > w.thickness / 2 and -0.02 <= s <= 1.02:
                hit = True
                break
        if not hit:
            return True
    return False


def drop_islands(walls: list[Wall]) -> tuple[list[Wall], int]:
    """Small groups that touch no other wall are usually furniture, symbols or lettering."""
    group = list(range(len(walls)))

    def find(i: int) -> int:
        while group[i] != i:
            group[i] = group[group[i]]
            i = group[i]
        return i

    for i, a in enumerate(walls):
        for j in range(i):
            b = walls[j]
            if find(i) != find(j) and (_touches(a.start, b) or _touches(a.end, b) or _touches(b.start, a) or _touches(b.end, a) or _cross(a, b)):
                group[find(i)] = find(j)
    extent: dict[int, float] = {}
    for g in {find(i) for i in range(len(walls))}:
        pts = [p for i, w in enumerate(walls) if find(i) == g for p in (w.start, w.end)]
        extent[g] = max(max(p[0] for p in pts) - min(p[0] for p in pts), max(p[1] for p in pts) - min(p[1] for p in pts))
    main = max(extent.values(), default=0.0)
    keep = [w for i, w in enumerate(walls) if extent[find(i)] >= 0.22 * main]
    return keep, len(walls) - len(keep)


def _cross(a: Wall, b: Wall) -> bool:
    x = _meet(a, b)
    return x is not None and _outside(x, a) <= 1 and _outside(x, b) <= 1


def drop_isolated(walls: list[Wall], outer: float) -> tuple[list[Wall], int]:
    """Short pieces that touch nothing, after everything that can be joined has been."""
    out = []
    for w in walls:
        joined = any(o is not w and (_touches(w.start, o) or _touches(w.end, o) or _touches(o.start, w) or _touches(o.end, w)) for o in walls)
        if joined or w.openings or w.length >= 8 * outer:
            if not joined:
                w.confidence *= 0.7
            out.append(w)
    return out, len(walls) - len(out)
