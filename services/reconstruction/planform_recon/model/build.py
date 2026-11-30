"""Builds walls, openings, floors and ceilings from a scene document."""

import math

from shapely.geometry import Point
from shapely.ops import unary_union

from .mesh import Node, as_multi, cap, oriented_rect, prism, sides
from .objects import catalog_materials, object_node

DOOR, FRAME, GLASS = "builtin_door", "builtin_frame", "builtin_glass"
BUILTIN_MATERIALS = [
    {"id": DOOR, "name": "Door", "baseColor": "#8a6a4a", "metalness": 0.0, "roughness": 0.7, "opacity": 1.0},
    {"id": FRAME, "name": "Frame", "baseColor": "#f2f0ec", "metalness": 0.0, "roughness": 0.6, "opacity": 1.0},
    {"id": GLASS, "name": "Glass", "baseColor": "#bcd6e0", "metalness": 0.0, "roughness": 0.05, "opacity": 0.28},
]
DEFAULT_WALL = {"id": "builtin_wall", "name": "Wall", "baseColor": "#e8e4da", "metalness": 0.0, "roughness": 0.85, "opacity": 1.0}
JOIN = 1e-3


def val(m: dict) -> float:
    return float(m["value"])


def _axis(w: dict):
    (ax, az), (bx, bz) = w["start"], w["end"]
    L = math.hypot(bx - ax, bz - az)
    return (ax, az), ((bx - ax) / L, (bz - az) / L), L


def footprints(walls: list[dict]) -> dict[str, object]:
    """One polygon per wall. They do not overlap, and together cover every corner."""
    ends: dict[str, list[tuple[tuple[float, float], list[dict]]]] = {}
    for w in walls:
        out = []
        for p in (w["start"], w["end"]):
            met = [o for o in walls if o is not w and any(math.dist(p, q) < JOIN for q in (o["start"], o["end"]))]
            out.append((tuple(p), met))
        ends[w["id"]] = out

    shapes = {}
    for w in walls:
        origin, u, L = _axis(w)
        half = val(w["thickness"]) / 2
        grow = [0.0, 0.0]
        extra = []
        for k, (p, met) in enumerate(ends[w["id"]]):
            for o in met:
                _, v, _ = _axis(o)
                sine = abs(u[0] * v[1] - u[1] * v[0])
                if sine > 0.985:
                    grow[k] = max(grow[k], val(o["thickness"]) / 2)
                elif sine > 0.05:
                    # Slanted corner: a round joint fills the wedge without overshooting either face.
                    extra.append(Point(p).buffer(min(half, val(o["thickness"]) / 2), quad_segs=8))
        rect = oriented_rect(origin, u, -grow[0], L + grow[1], half)
        shapes[w["id"]] = unary_union([rect, *extra]) if extra else rect

    taken = None
    result = {}
    for w in sorted(walls, key=lambda x: (-val(x["thickness"]), x["id"])):
        s = shapes[w["id"]]
        result[w["id"]] = as_multi(s if taken is None else s.difference(taken))
        taken = s if taken is None else unary_union([taken, s])
    return result


def wall_node(w: dict, footprint, openings: list[dict], materials: set[str]) -> Node:
    node = Node(w["id"], "wall", "structural", "Wall")
    origin, u, _ = _axis(w)
    base, H = val(w["baseElevation"]), val(w["height"])
    left = (u[1], -u[0])  # left of travel seen from above
    mats = {s: (w["materials"][s] if w["materials"][s] in materials else DEFAULT_WALL["id"]) for s in ("left", "right")}

    def choose(n):
        return node.part(mats["right"] if n[0] * left[0] + n[2] * left[1] < -0.5 else mats["left"])

    cuts = []
    for o in openings:
        half = val(o["width"]) / 2
        hole = oriented_rect(origin, u, val(o["offset"]) - half, val(o["offset"]) + half, val(w["thickness"]) * 3)
        lo = val(o["sillHeight"])
        cuts.append((lo, min(H, lo + val(o["height"])), hole))
    levels = sorted({0.0, H, *(c[0] for c in cuts), *(c[1] for c in cuts)})
    bands = []
    for y0, y1 in zip(levels, levels[1:]):
        mid = (y0 + y1) / 2
        holes = [h for lo, hi, h in cuts if lo < mid < hi]
        bands.append((y0, y1, as_multi(footprint.difference(unary_union(holes))) if holes else footprint))
    for y0, y1, shape in bands:
        sides(shape, base + y0, base + y1, choose)
    top = node.part(mats["left"])
    cap(top, bands[0][2], base, False)
    cap(top, bands[-1][2], base + H, True)
    for (_, y, below), (_, _, above) in zip(bands, bands[1:]):
        if below is above:
            continue
        cap(top, below.difference(above), base + y, True)
        cap(top, above.difference(below), base + y, False)
    return node


def opening_node(o: dict, w: dict) -> Node | None:
    if o["kind"] == "void":
        return None
    origin, u, _ = _axis(w)
    c, half = val(o["offset"]), val(o["width"]) / 2
    y0 = val(w["baseElevation"]) + val(o["sillHeight"])
    y1 = min(y0 + val(o["height"]), val(w["baseElevation"]) + val(w["height"]))
    node = Node(o["id"], o["kind"], "structural", o["kind"].capitalize())
    gap = 0.004
    if o["kind"] == "door":
        prism(node.part(DOOR), oriented_rect(origin, u, c - half + gap, c + half - gap, 0.02), y0 + gap, y1 - gap)
        return node
    f = min(0.05, half * 0.3, (y1 - y0) * 0.2)
    depth = min(0.035, val(w["thickness"]) * 0.4)
    frame = node.part(FRAME)
    prism(frame, oriented_rect(origin, u, c - half + gap, c - half + f, depth), y0 + gap, y1 - gap)
    prism(frame, oriented_rect(origin, u, c + half - f, c + half - gap, depth), y0 + gap, y1 - gap)
    prism(frame, oriented_rect(origin, u, c - half + f, c + half - f, depth), y0 + gap, y0 + f)
    prism(frame, oriented_rect(origin, u, c - half + f, c + half - f, depth), y1 - f, y1 - gap)
    prism(node.part(GLASS), oriented_rect(origin, u, c - half + f, c + half - f, 0.004), y0 + f, y1 - f)
    return node


def build(scene: dict) -> tuple[list[tuple[str, list[Node]]], list[dict]]:
    """Returns named groups of nodes, and the materials they use."""
    from shapely.geometry import Polygon

    materials = {m["id"] for m in scene["materials"]}
    by_wall: dict[str, list[dict]] = {}
    for o in scene["openings"]:
        by_wall.setdefault(o["wallId"], []).append(o)
    walls = {w["id"]: w for w in scene["walls"]}
    shapes = footprints(scene["walls"])
    wall_nodes = [wall_node(w, shapes[w["id"]], by_wall.get(w["id"], []), materials) for w in scene["walls"] if polygons_in(shapes[w["id"]])]
    opening_nodes = [n for n in (opening_node(o, walls[o["wallId"]]) for o in scene["openings"]) if n]
    names = {r["id"]: r["name"] for r in scene["rooms"]}
    floors, ceilings = [], []
    for s in scene["slabs"]:
        node = Node(s["id"], s["kind"], "structural", names.get(s["roomId"] or "", s["kind"].capitalize()))
        y, t = val(s["elevation"]), val(s["thickness"])
        mat = s["materialId"] if s["materialId"] in materials else DEFAULT_WALL["id"]
        prism(node.part(mat), as_multi(Polygon(s["polygon"])), *((y - t, y) if s["kind"] == "floor" else (y, y + t)))
        (floors if s["kind"] == "floor" else ceilings).append(node)
    objects = [n for n in (object_node(o, materials) for o in scene.get("objects", [])) if n]
    groups = [("walls", wall_nodes), ("openings", opening_nodes), ("floors", floors), ("ceilings", ceilings), ("objects", objects)]
    return groups, [*scene["materials"], DEFAULT_WALL, *BUILTIN_MATERIALS, *catalog_materials()]


def polygons_in(shape) -> bool:
    return not shape.is_empty
