"""Depth maps to points with normals."""

import cv2
import numpy as np


def normals_from_grid(P: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Unit normals facing the camera at the origin, and a mask of where the surface is smooth enough to have one."""
    Z = P[..., 2]
    du = np.zeros_like(P)
    dv = np.zeros_like(P)
    du[:, 2:-2] = P[:, 4:] - P[:, :-4]
    dv[2:-2] = P[4:] - P[:-4]
    n = np.cross(du, dv)
    l = np.linalg.norm(n, axis=2)
    n = n / np.maximum(l, 1e-12)[..., None]
    n[(n * P).sum(axis=2) > 0] *= -1
    jump = np.maximum(np.abs(du[..., 2]), np.abs(dv[..., 2])) / np.maximum(Z, 1e-6)
    ok = (l > 1e-12) & (jump < 0.12) & (Z > 0)
    ok[:2] = ok[-2:] = False
    ok[:, :2] = ok[:, -2:] = False
    return n, ok


def smooth_depth(z: np.ndarray) -> np.ndarray:
    """Keeps depth edges, removes the ripple that would upset normals."""
    z = z.astype(np.float32)
    return cv2.bilateralFilter(z, 7, 0.04 * float(np.median(z)), 3)


def resize_to(img: np.ndarray, width: int) -> tuple[np.ndarray, float]:
    s = min(1.0, width / max(img.shape[:2]))
    if s == 1.0:
        return img, 1.0
    size = round(img.shape[1] * s), round(img.shape[0] * s)
    return cv2.resize(img, size, interpolation=cv2.INTER_AREA), size[0] / img.shape[1]


def surface_weight(P: np.ndarray, n: np.ndarray) -> np.ndarray:
    """Area each pixel covers, so near surfaces do not count for more. Grazing pixels are unreliable and capped."""
    d = np.linalg.norm(P, axis=-1)
    cos = np.abs((n * P).sum(axis=-1)) / np.maximum(d, 1e-9)
    return d ** 2 / np.maximum(cos, 0.25) * (cos > 0.08)
