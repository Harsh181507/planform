"""Wall masks and the straight bars inside them."""

import cv2
import numpy as np

from .prepare import stroke_width
from .types import Wall


def line_width(ink: np.ndarray, sw: np.ndarray, limit: float | None = None) -> float:
    """Typical width of thin linework, weighting each stroke by its length and not its area."""
    limit = limit or line_limit(ink)
    w = sw[(sw > 0) & (sw <= limit)]
    if w.size == 0:
        return 1.0
    hist = np.bincount(w) / np.maximum(1, np.arange(w.max() + 1))
    return float(max(1, np.argmax(hist)))


def line_limit(ink: np.ndarray) -> float:
    """Strokes up to this many pixels can be linework. Wider ones cannot."""
    return max(4.0, 0.0025 * max(ink.shape))


def _components(mask: np.ndarray, connectivity: int = 8):
    n, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=connectivity)
    return n, labels, stats


def filled_mask(ink: np.ndarray, sw: np.ndarray, lw: float) -> tuple[np.ndarray, np.ndarray]:
    """Walls drawn solid: ink clearly wider than the linework. Returns walls, and everything solid before small pieces are dropped."""
    t = max(lw * 1.9, lw + 2, 3)
    # A filled wall keeps its edge pixels, so grow the core back inside the ink.
    core = sw >= t
    mask = core & (cv2.morphologyEx(core.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0)
    return clean(mask, t, ink), mask


def clean(mask: np.ndarray, t: float, ink: np.ndarray) -> np.ndarray:
    """Removes solid blobs, lettering and the sheet border."""
    if not mask.any():
        return mask
    outer = outer_thickness(mask)
    k = int(2.2 * outer) | 1
    blob = cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_OPEN, np.ones((k, k), np.uint8))
    if blob.any():
        blob = cv2.dilate(blob, np.ones((5, 5), np.uint8))
        mask = mask & (blob == 0)
    h, w = mask.shape
    n, labels, stats = _components(mask)
    if n <= 1:
        return mask
    ext = np.maximum(stats[:, cv2.CC_STAT_WIDTH], stats[:, cv2.CC_STAT_HEIGHT])
    keep = ext >= max(6 * t, 0.025 * max(h, w))
    keep[0] = False
    area = stats[:, cv2.CC_STAT_AREA]
    total = np.count_nonzero(ink)
    for i in range(1, n):
        framing = stats[i, cv2.CC_STAT_WIDTH] > 0.9 * w and stats[i, cv2.CC_STAT_HEIGHT] > 0.9 * h
        if keep[i] and framing and total - area[i] > 0.3 * area[i]:
            keep[i] = not _is_border(labels, i, stats[i])
    return keep[labels]


def _is_border(labels: np.ndarray, i: int, stat) -> bool:
    """A sheet border is an unbroken rectangle. Outer walls are interrupted by doors and windows, or have corners cut off."""
    x, y, bw, bh, area = (int(v) for v in stat)
    sub = labels[y:y + bh, x:x + bw] == i
    # Lettering may touch the border, so look for an unbroken line near each side and not exactly on it.
    rows, cols = sub.mean(axis=1), sub.mean(axis=0)
    my, mx = max(2, bh // 12), max(2, bw // 12)
    unbroken = all(v > 0.96 for v in (rows[:my].max(), rows[-my:].max(), cols[:mx].max(), cols[-mx:].max()))
    thin = area / (2 * (bw + bh)) < 0.012 * max(bw, bh)
    return unbroken and thin and sub[my:-my, mx:-mx].mean() < 0.01


def outer_thickness(mask: np.ndarray) -> float:
    """Thickness of the thick walls. Junction squares have long runs both ways, so extreme values are ignored."""
    sw = stroke_width(mask)
    w = sw[sw > 0]
    if w.size == 0:
        return 1.0
    return float(np.percentile(w[w <= 3 * np.median(w)], 88))


def hollow_mask(ink: np.ndarray, lw: float) -> tuple[np.ndarray, np.ndarray, float]:
    """Walls drawn as two parallel lines: long, narrow regions of enclosed paper.

    Returns the walls, everything solid before small pieces are dropped, and how much to add to each thickness.
    """
    n, labels, stats = _components(~ink, connectivity=4)
    dt = cv2.distanceTransform((~ink).astype(np.uint8), cv2.DIST_L2, 5)
    h, w = ink.shape
    half = np.zeros(n, np.float32)
    np.maximum.at(half, labels.ravel(), dt.ravel())
    area = stats[:, cv2.CC_STAT_AREA].astype(np.float64)
    x0, y0, bw, bh = stats[:, 0], stats[:, 1], stats[:, 2], stats[:, 3]
    inside = (x0 > 0) & (y0 > 0) & (x0 + bw < w) & (y0 + bh < h)
    width = np.maximum(2 * half - 1, 1)
    length = area / width
    cand = inside & (width >= max(2, 1.2 * lw)) & (width <= 0.06 * max(h, w)) & (length >= 4 * width) & (length >= 0.01 * max(h, w))
    cand[0] = False
    rect = area >= 0.8 * bw * bh
    ids = np.flatnonzero(cand)
    if ids.size == 0:
        return np.zeros_like(ink), np.zeros_like(ink), 0.0
    reach = int(round(lw * 2.5)) + 2

    def beyond(i: int, vertical: bool) -> list[int]:
        """The first region met past each end of a box, walking outwards from the middle of that end."""
        cx, cy = x0[i] + (bw[i] - 1) / 2, y0[i] + (bh[i] - 1) / 2
        out = []
        for sign in (-1, 1):
            found = 0
            for step in range(1, reach + 1):
                off = sign * ((bh[i] if vertical else bw[i]) / 2 + step)
                xi, yi = (int(round(cx)), int(round(cy + off))) if vertical else (int(round(cx + off)), int(round(cy)))
                if 0 <= xi < w and 0 <= yi < h and labels[yi, xi] not in (0, i):
                    found = int(labels[yi, xi])
                    break
            out.append(found)
        return out

    drop = set()
    for i in np.flatnonzero(inside & rect & (width <= 0.06 * max(h, w)) & (width >= 2)):
        horizontal = bw[i] >= bh[i]
        e = beyond(i, vertical=not horizontal)
        # A window pane sits between two pieces of wall, closed off by its jambs.
        if cand[i] and all(j > 0 and cand[j] and j != i for j in e):
            drop.add(int(i))
        # Treads, shelving and paired panes repeat side by side. Walls do not.
        for j in beyond(i, vertical=bool(horizontal)):
            if j > 0 and j != i and rect[j] and 0.8 < area[j] / area[i] < 1.25:
                drop.add(int(i))
    keep = np.zeros(n, bool)
    keep[[i for i in ids if int(i) not in drop]] = True
    if not keep.any():
        return np.zeros_like(ink), np.zeros_like(ink), 0.0
    kept = np.flatnonzero(keep)
    order = kept[np.argsort(width[kept])]
    cum = np.cumsum(length[order])
    typical = float(width[order][np.searchsorted(cum, cum[-1] / 2)])
    keep &= (width >= 0.3 * typical) & (width <= 2.5 * typical)
    # Short closed pieces: piers and returns as thick as a wall that is already known.
    known = np.unique(np.round(width[keep]))
    near = np.abs(width[:, None] - known[None, :]).min(axis=1) <= np.maximum(2, 0.2 * width)
    # Corner pieces are not rectangles, but they are as wide as a wall.
    corner = inside & ~rect & ~keep & near & (length >= 1.2 * width) & (area >= 0.2 * bw * bh) & (area <= 0.75 * bw * bh)
    corner[0] = False
    wallish = keep | corner | (inside & rect & near)
    for i in np.flatnonzero(inside & rect & ~keep):
        if int(i) in drop or i == 0:
            continue
        for across, along, vertical in ((bh[i], bw[i], False), (bw[i], bh[i], True)):
            if not (np.abs(known - across) <= np.maximum(2, 0.15 * known)).any() or not 0.4 * across <= along <= 4.5 * across:
                continue
            closed = all(j > 0 and wallish[j] for j in beyond(i, vertical))
            # Between two walls, a long piece is a window and a short one a pier.
            if not closed or along <= 1.4 * across:
                keep[i] = True
            break
    keep |= corner
    mask = keep[labels]
    # A wall face is the middle of its line, so grow by half a line.
    g = max(1, int(round(lw / 2)))
    grown = cv2.dilate(mask.astype(np.uint8), np.ones((2 * g + 1, 2 * g + 1), np.uint8)) > 0
    # Join pieces separated only by a line drawn across the wall.
    c = max(3, int(round(lw)) + 1) | 1
    joined = cv2.morphologyEx(grown.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((c, c), np.uint8)) > 0
    return clean(joined, max(3.0, 0.4 * (typical + lw)), ink), joined, lw - 2 * g


def bars(mask: np.ndarray) -> tuple[list[Wall], float]:
    """Straight wall pieces, in image coordinates where pixel n covers [n, n + 1]."""
    if not mask.any():
        return [], 0.0
    outer = outer_thickness(mask)
    k = max(5, int(round(1.65 * outer)) + 1)
    m = mask.astype(np.uint8)
    hor = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((1, k), np.uint8))
    ver = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((k, 1), np.uint8))
    # Solid areas survive both openings. Keep them where they continue a bar.
    walls = _axis_bars(hor, k, outer, horizontal=True)
    walls += [_transpose(w) for w in _axis_bars(ver.T.copy(), k, outer, horizontal=True)]
    covered = np.zeros_like(m)
    for w in walls:
        paint(covered, w, grow=1.5)
    rest = (m > 0) & (covered == 0)
    walls += _diagonals(rest, outer)
    for w in walls:
        paint(covered, w, grow=1.5)
    walls += _stubs((m > 0) & (covered == 0), walls, outer)
    return walls, outer


def _transpose(w: Wall) -> Wall:
    return Wall((w.start[1], w.start[0]), (w.end[1], w.end[0]), w.thickness, w.confidence)


def paint(canvas: np.ndarray, w: Wall, grow: float = 0.0, value: int = 1) -> None:
    (x0, y0), (x1, y1) = w.start, w.end
    ux, uy = w.direction
    t = w.thickness / 2 + grow
    quad = np.array([
        (x0 - ux * grow - uy * t, y0 - uy * grow + ux * t), (x1 + ux * grow - uy * t, y1 + uy * grow + ux * t),
        (x1 + ux * grow + uy * t, y1 + uy * grow - ux * t), (x0 - ux * grow + uy * t, y0 - uy * grow - ux * t),
    ])
    cv2.fillPoly(canvas, [np.round((quad - 0.5) * 16).astype(np.int32)], value, cv2.LINE_8, 4)


def _axis_bars(hor: np.ndarray, k: int, outer: float, horizontal: bool) -> list[Wall]:
    n, labels, stats = _components(hor, connectivity=4)
    out: list[Wall] = []
    for i in range(1, n):
        x, y, bw, bh, _ = stats[i]
        sub = labels[y:y + bh, x:x + bw] == i
        top = np.argmax(sub, axis=0).astype(np.float64)
        bottom = bh - np.argmax(sub[::-1], axis=0).astype(np.float64)
        # A step in either face means two walls of different thickness or offset that share rows.
        step = np.zeros(bw, bool)
        lag = max(2, int(outer // 3))
        if bw > 2 * lag:
            jump = np.maximum(np.abs(top[lag:] - top[:-lag]), np.abs(bottom[lag:] - bottom[:-lag]))
            # Relative to this bar: a step that is nothing on an outer wall is a lot on a partition.
            limit = max(2.0, 0.22 * min(outer, float(np.median(bottom - top))))
            hits = np.flatnonzero(jump > limit)
            for group in np.split(hits, np.flatnonzero(np.diff(hits) > 1) + 1) if hits.size else []:
                step[int(group.mean()) + lag // 2 + 1] = True
        cuts = [0]
        for c in (*np.flatnonzero(step).tolist(), bw):
            # A sliver is noise on the end of its neighbour, such as a door leaf touching the jamb.
            if c - cuts[-1] >= 0.5 * k:
                cuts.append(c)
        cuts[-1] = bw if len(cuts) > 1 else cuts[-1]
        for a, b in zip(cuts, cuts[1:]):
            t, bt = top[a:b], bottom[a:b]
            thick = float(np.median(bt - t))
            if thick < 2 or (b - a) < 1.2 * thick:
                continue
            xs = np.arange(a, b) + 0.5
            mid = (t + bt) / 2
            good = np.abs(bt - t - thick) <= max(1.5, 0.2 * thick)
            if good.sum() < 3:
                continue
            ok = np.flatnonzero(good)
            lead, tail = int(ok[0]), int(len(good) - 1 - ok[-1])
            # Trim a ragged start or end, but only a few columns of it.
            lead, tail = (v if v <= 0.5 * k else 0 for v in (lead, tail))
            slope, c = np.polyfit(xs[good], mid[good], 1) if b - a > 2 * thick else (0.0, float(np.median(mid[good])))
            solid = float(sub[:, a:b].sum() / max(1.0, thick * (b - a)))
            conf = 0.95 * min(1.0, good.mean() + 0.1) * min(1.0, solid)
            a, b = a + lead, b - tail
            ya, yb = y + slope * a + c, y + slope * b + c
            if abs(slope) < 0.02:
                ya = yb = y + float(np.median(mid[good]))
            out.append(Wall((float(x + a), float(ya)), (float(x + b), float(yb)), thick, conf))
    return out


def _diagonals(rest: np.ndarray, outer: float) -> list[Wall]:
    n, labels, stats = _components(rest)
    out = []
    for i in range(1, n):
        x, y, bw, bh, area = stats[i]
        if max(bw, bh) < 2.5 * outer:
            continue
        ys, xs = np.nonzero(labels[y:y + bh, x:x + bw] == i)
        pts = np.column_stack([xs + x + 0.5, ys + y + 0.5]).astype(np.float32)
        c = pts.mean(axis=0)
        _, _, vt = np.linalg.svd(pts - c, full_matrices=False)
        u, v = vt[0], vt[1]
        s, t = (pts - c) @ u, (pts - c) @ v
        long = float(s.max() - s.min()) + 1
        thick = float(area / long)
        spread = float(np.percentile(t, 97.5) - np.percentile(t, 2.5)) / 0.95
        if long < 3 * thick or thick < 2 or spread > 1.5 * thick or thick > 2 * outer:
            continue
        angle = abs(np.degrees(np.arctan2(u[1], u[0]))) % 90
        if min(angle, 90 - angle) < 4:
            continue
        a, b = c + u * s.min(), c + u * s.max()
        out.append(Wall((float(a[0]), float(a[1])), (float(b[0]), float(b[1])), max(thick, spread), 0.75))
    return out


def _stubs(rest: np.ndarray, walls: list[Wall], outer: float) -> list[Wall]:
    """Short returns beside doors are too short to be bars. They are accepted only when they stand on a bar."""
    n, labels, stats = _components(rest)
    out = []
    for i in range(1, n):
        x, y, bw, bh, area = (float(v) for v in stats[i])
        if min(bw, bh) < 0.3 * outer or area < 0.75 * bw * bh or max(bw, bh) > 3.5 * outer:
            continue
        for w in walls:
            half = w.thickness / 2 + 4
            lo, hi = (min(w.start[0], w.end[0]), max(w.start[0], w.end[0])) if w.axis == "h" else (min(w.start[1], w.end[1]), max(w.start[1], w.end[1]))
            if w.axis == "h" and lo - 4 <= x and x + bw <= hi + 4:
                cy, cx = w.start[1], x + bw / 2
                if 0 <= y - cy <= half:
                    out.append(Wall((cx, cy), (cx, y + bh), bw, 0.6))
                    break
                if 0 <= cy - (y + bh) <= half:
                    out.append(Wall((cx, cy), (cx, y), bw, 0.6))
                    break
            if w.axis == "v" and lo - 4 <= y and y + bh <= hi + 4:
                cx, cy = w.start[0], y + bh / 2
                if 0 <= x - cx <= half:
                    out.append(Wall((cx, cy), (x + bw, cy), bh, 0.6))
                    break
                if 0 <= cx - (x + bw) <= half:
                    out.append(Wall((cx, cy), (x, cy), bh, 0.6))
                    break
    return out
