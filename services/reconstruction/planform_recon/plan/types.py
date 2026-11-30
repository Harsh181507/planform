import math
import secrets
from dataclasses import dataclass, field

Point = tuple[float, float]


def new_id(kind: str) -> str:
    return f"{kind}_{secrets.token_hex(10)}"


@dataclass
class Opening:
    kind: str
    offset: float
    width: float
    confidence: float
    hinge: str | None = None
    side: str | None = None
    panel: bool = False  # recognised by a thick line drawn in the gap


@dataclass
class Wall:
    start: Point
    end: Point
    thickness: float
    confidence: float
    openings: list[Opening] = field(default_factory=list)

    @property
    def length(self) -> float:
        return math.dist(self.start, self.end)

    @property
    def axis(self) -> str | None:
        """'h' or 'v' for exactly axis-aligned walls."""
        if self.start[1] == self.end[1]:
            return "h"
        if self.start[0] == self.end[0]:
            return "v"
        return None

    @property
    def direction(self) -> Point:
        n = self.length or 1.0
        return (self.end[0] - self.start[0]) / n, (self.end[1] - self.start[1]) / n

    def at(self, d: float) -> Point:
        u = self.direction
        return self.start[0] + u[0] * d, self.start[1] + u[1] * d


@dataclass
class Plan:
    walls: list[Wall]
    mode: str
    warnings: list[dict] = field(default_factory=list)

    def warn(self, code: str, message: str) -> None:
        self.warnings.append({"code": code, "message": message})

    def geometry(self) -> dict:
        walls, openings = [], []
        for w in self.walls:
            wid = new_id("wall")
            walls.append({
                "id": wid, "start": _pt(w.start), "end": _pt(w.end), "thickness": round(w.thickness, 2),
                "confidence": round(w.confidence, 2), "origin": "detected", "confirmed": False,
            })
            for o in w.openings:
                openings.append({
                    "id": new_id("open"), "wallId": wid, "kind": o.kind, "offset": round(o.offset, 2), "width": round(o.width, 2),
                    "hinge": o.hinge, "side": o.side, "confidence": round(o.confidence, 2), "origin": "detected", "confirmed": False,
                })
        return {"walls": walls, "openings": openings}


def _pt(p: Point) -> list[float]:
    return [round(p[0], 2), round(p[1], 2)]
