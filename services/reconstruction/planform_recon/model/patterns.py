"""Generated textures. The same rules as packages/scene-geometry/src/patterns.ts, so a file looks like the editor."""

import io
from functools import lru_cache

import numpy as np
from PIL import Image

SIZE = 512


def _hash(x, y, seed: int):
    x, y = np.asarray(x, np.int64), np.asarray(y, np.int64)
    h = (x * 374761393 + y * 668265263 + seed * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFFFFFF) / 4294967296


def _noise(u, v, cells: int, seed: int):
    x, y = u * cells, v * cells
    x0, y0 = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    fx, fy = x - x0, y - y0
    s, t = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = _hash(x0 % cells, y0 % cells, seed), _hash((x0 + 1) % cells, y0 % cells, seed)
    c, d = _hash(x0 % cells, (y0 + 1) % cells, seed), _hash((x0 + 1) % cells, (y0 + 1) % cells, seed)
    return (a + (b - a) * s) * (1 - t) + (c + (d - c) * s) * t


def _fbm(u, v, cells: int, seed: int):
    return (_noise(u, v, cells, seed) * 4 + _noise(u, v, cells * 2, seed + 1) * 2 + _noise(u, v, cells * 4, seed + 2)) / 7


def _frac(x):
    return x - np.floor(x)


def value(kind: str, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    if kind == "planks":
        row = np.floor(v * 8).astype(np.int64)
        along = _frac(u + _hash(row, 7, 3))
        board = np.floor(along * 2).astype(np.int64)
        gap = (_frac(v * 8) < 0.03) | (_frac(along * 2) < 0.006)
        grain = _noise(_frac(u + row * 0.37), v, 64, 11) * 0.25 + _fbm(u, _frac(v * 8) / 8 + row / 8, 16, 5) * 0.35
        return np.minimum(1, np.where(gap, 1.0, grain + _hash(row, board, 9) * 0.35))
    if kind == "marble":
        warp = _fbm(u, v, 4, 21) * 1.6
        vein = np.abs(np.sin((u * 2 + v * 4 + warp * 2) * np.pi))
        return np.minimum(1, np.maximum(0, 1 - vein * 7) * (0.35 + 0.65 * _fbm(u, v, 8, 33)) + _fbm(u, v, 4, 41) * 0.16)
    if kind == "tile":
        return np.where((_frac(u * 2) < 0.012) | (_frac(v * 2) < 0.012), 1.0, _fbm(u, v, 8, 51) * 0.12)
    if kind == "brick":
        row = np.floor(v * 12).astype(np.int64)
        x = _frac(u * 4 + (row % 2) * 0.5)
        return np.where((_frac(v * 12) < 0.12) | (x < 0.04), 1.0, _fbm(u, v, 16, 61) * 0.25)
    if kind == "concrete":
        return _fbm(u, v, 6, 71) * 0.7
    if kind == "terrazzo":
        n = 24
        cx, cy = np.floor(u * n).astype(np.int64), np.floor(v * n).astype(np.int64)
        best = np.ones_like(u)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                x, y = (cx + i + n) % n, (cy + j + n) % n
                px, py = (cx + i + 0.2 + 0.6 * _hash(x, y, 81)) / n, (cy + j + 0.2 + 0.6 * _hash(x, y, 82)) / n
                best = np.minimum(best, np.hypot(u - px, v - py) * n / (0.1 + 0.32 * _hash(x, y, 83)))
        return np.where(best < 1, 0.35 + 0.65 * _hash(cx, cy, 84), 0.0)
    if kind == "fabric":
        return 0.25 + 0.35 * ((_frac(u * 64) < 0.5) == (_frac(v * 64) < 0.5)) + _noise(u, v, 128, 91) * 0.4
    raise ValueError(f"unknown pattern {kind}")


@lru_cache(maxsize=64)
def jpeg(kind: str, base: str, accent: str) -> bytes:
    c = (np.arange(SIZE) + 0.5) / SIZE
    u, v = np.meshgrid(c, c)
    t = np.clip(value(kind, u, v), 0, 1)[..., None]
    a, b = (np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float) for h in (base, accent))
    out = io.BytesIO()
    Image.fromarray((a + (b - a) * t).round().astype(np.uint8)).save(out, "JPEG", quality=88)
    return out.getvalue()
