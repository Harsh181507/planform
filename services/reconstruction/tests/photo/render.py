"""Renders rooms whose shape and cameras are known exactly. Surfaces carry noise texture so that features can be matched."""

from dataclasses import dataclass, field

import cv2
import numpy as np


@dataclass
class Box:
    lo: tuple[float, float, float]
    hi: tuple[float, float, float]
    seed: int = 1
    tint: tuple[int, int, int] = (150, 120, 90)


@dataclass
class Room:
    """X right, Y up, Z towards the viewer. The floor is at 0."""
    width: float = 4.2
    depth: float = 5.0
    height: float = 2.6
    boxes: list[Box] = field(default_factory=lambda: [Box((0.0, 0, 1.2), (0.9, 0.8, 3.2), 11), Box((2.9, 0, 0.0), (4.2, 1.9, 0.6), 12, (190, 185, 175)), Box((1.8, 0, 2.2), (2.6, 0.45, 3.0), 13, (120, 90, 70))])


def noise(seed: int, n: int = 1024) -> np.ndarray:
    r = np.random.default_rng(seed)
    out = np.zeros((n, n), np.float32)
    for s, a in ((8, 1), (32, 1), (128, 1.2), (512, 0.8)):
        out += a * cv2.resize(r.random((s, s), dtype=np.float32), (n, n), interpolation=cv2.INTER_CUBIC)
    return (out - out.min()) / np.ptp(out)


def render(room: Room, eye, yaw: float, pitch: float, size=(960, 720), fov: float = 66.0):
    """yaw 0 looks along -Z, positive to the left. Returns image, depth along the axis, object mask, camera-to-world rotation."""
    w, h = size
    f = max(w, h) / 2 / np.tan(np.radians(fov / 2))
    X, Y = np.meshgrid((np.arange(w) + 0.5 - w / 2) / f, (np.arange(h) + 0.5 - h / 2) / f)
    cy, sy, cp, sp = np.cos(yaw), np.sin(yaw), np.cos(pitch), np.sin(pitch)
    fwd = np.array([-sy * cp, sp, -cy * cp])
    right = np.array([cy, 0, -sy])
    down = np.cross(fwd, right)
    R = np.column_stack([right, down, fwd])
    d = np.dstack([X, Y, np.ones_like(X)]) @ R.T
    o = np.array(eye, float)
    best = np.full((h, w), np.inf)
    img = np.zeros((h, w, 3), np.float32)
    obj = np.zeros((h, w), bool)

    def shade(t, mask, u, v, seed, tint, gain):
        tex = noise(seed)
        a, b = (u[mask] * 220).astype(int) % 1024, (v[mask] * 220).astype(int) % 1024
        img[mask] = np.array(tint, np.float32) * (0.55 + 0.75 * tex[b, a])[:, None] * gain
        best[mask] = t[mask]

    def plane(axis, at, seed, tint, gain, inside=None, is_obj=False):
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (at - o[axis]) / d[..., axis]
        P = o + d * np.where(np.isfinite(t), t, 0)[..., None]
        ok = np.isfinite(t) & (t > 1e-3) & (t < best)
        if inside is not None:
            lo, hi = inside
            for k in range(3):
                if k != axis:
                    ok &= (P[..., k] >= lo[k]) & (P[..., k] <= hi[k])
        a, b = [k for k in range(3) if k != axis]
        shade(t, ok, np.abs(P[..., a]) + 0.01, np.abs(P[..., b]) + 0.01, seed, tint, gain)
        obj[ok] = is_obj

    W, H, D = room.width, room.height, room.depth
    lo, hi = np.array([0, 0, 0]) - 1e-6, np.array([W, H, D]) + 1e-6
    plane(1, 0.0, 1, (150, 115, 80), 1.0, (lo, hi))
    plane(1, H, 2, (235, 235, 230), 0.95, (lo, hi))
    plane(0, 0.0, 3, (200, 190, 170), 0.85, (lo, hi))
    plane(0, W, 4, (190, 195, 185), 0.8, (lo, hi))
    plane(2, 0.0, 5, (205, 200, 195), 0.95, (lo, hi))
    plane(2, D, 6, (180, 185, 195), 0.75, (lo, hi))
    for b in room.boxes:
        for axis in range(3):
            plane(axis, b.lo[axis], b.seed + axis, b.tint, 0.7, (np.array(b.lo) - 1e-6, np.array(b.hi) + 1e-6), True)
            plane(axis, b.hi[axis], b.seed + axis + 5, b.tint, 0.9, (np.array(b.lo) - 1e-6, np.array(b.hi) + 1e-6), True)
    return np.clip(img, 0, 255).astype(np.uint8), best.astype(np.float32), obj, R


def tour(room: Room, n: int = 24):
    """A slow walk around the middle of the room, looking outwards across it."""
    out = []
    for i in range(n):
        a = 2 * np.pi * i / n
        eye = (room.width / 2 + 0.9 * np.sin(a), 1.5 + 0.1 * np.sin(3 * a), room.depth / 2 + 1.1 * np.cos(a))
        out.append((eye, a, -0.12 + 0.06 * np.cos(2 * a)))
    return out
