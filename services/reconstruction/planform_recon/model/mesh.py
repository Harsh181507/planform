"""Flat-shaded triangles grouped by material. Y up, metres."""

import math
from dataclasses import dataclass, field

import numpy as np
import shapely
from shapely.geometry import MultiPolygon, Polygon
from shapely.geometry.polygon import orient

MIN_AREA = 1e-7


@dataclass
class Part:
    positions: list[tuple[float, float, float]] = field(default_factory=list)
    normals: list[tuple[float, float, float]] = field(default_factory=list)
    uvs: list[tuple[float, float]] = field(default_factory=list)

    @property
    def triangles(self) -> int:
        return len(self.positions) // 3

    def tri(self, a, b, c, n, uv=None) -> None:
        # Wind the triangle to agree with its normal, whatever order the caller had.
        ab, ac = np.subtract(b, a), np.subtract(c, a)
        if float(np.dot(np.cross(ab, ac), n)) < 0:
            b, c = c, b
            uv = (uv[0], uv[2], uv[1]) if uv else None
        self.positions += [a, b, c]
        self.normals += [n, n, n]
        self.uvs += list(uv) if uv else [(0.0, 0.0)] * 3


@dataclass
class Node:
    id: str
    kind: str
    layer: str
    name: str
    parts: dict[str, Part] = field(default_factory=dict)

    def part(self, material: str) -> Part:
        return self.parts.setdefault(material, Part())


def polygons(shape) -> list[Polygon]:
    if shape.is_empty:
        return []
    geoms = shape.geoms if hasattr(shape, "geoms") else [shape]
    return [g for g in geoms if isinstance(g, Polygon) and g.area > MIN_AREA]


def cap(part: Part, shape, y: float, up: bool) -> None:
    n = (0.0, 1.0 if up else -1.0, 0.0)
    for poly in polygons(shape):
        for t in shapely.constrained_delaunay_triangles(poly).geoms:
            p = [(float(x), float(z)) for x, z in list(t.exterior.coords)[:3]]
            part.tri(*[(x, y, z) for x, z in p], n, tuple(p))


def sides(shape, y0: float, y1: float, choose) -> None:
    """Vertical faces of an extrusion. choose(normal) returns the part a face belongs to."""
    for poly in polygons(shape):
        poly = orient(poly, 1.0)
        for ring in (poly.exterior, *poly.interiors):
            c = list(ring.coords)
            run = 0.0
            for (ax, az), (bx, bz) in zip(c, c[1:]):
                L = math.hypot(bx - ax, bz - az)
                if L < 1e-9:
                    continue
                # Counter-clockwise exterior in (x, z): outside is to the right of travel.
                n = ((bz - az) / L, 0.0, -(bx - ax) / L)
                part = choose(n)
                u0, u1 = run, run + L
                a, b, d, e = (ax, y0, az), (bx, y0, bz), (bx, y1, bz), (ax, y1, az)
                part.tri(a, b, d, n, ((u0, y0), (u1, y0), (u1, y1)))
                part.tri(a, d, e, n, ((u0, y0), (u1, y1), (u0, y1)))
                run = u1


def prism(part: Part, shape, y0: float, y1: float) -> None:
    sides(shape, y0, y1, lambda _n: part)
    cap(part, shape, y1, True)
    cap(part, shape, y0, False)


def oriented_rect(origin, u, d0: float, d1: float, half: float) -> Polygon:
    """Rectangle along direction u from origin, between distances d0 and d1, half wide to each side."""
    (x, z), (ux, uz) = origin, u
    return Polygon([
        (x + ux * d0 - uz * half, z + uz * d0 + ux * half), (x + ux * d1 - uz * half, z + uz * d1 + ux * half),
        (x + ux * d1 + uz * half, z + uz * d1 - ux * half), (x + ux * d0 + uz * half, z + uz * d0 - ux * half),
    ])


def as_multi(shape) -> MultiPolygon:
    return MultiPolygon(polygons(shape))
