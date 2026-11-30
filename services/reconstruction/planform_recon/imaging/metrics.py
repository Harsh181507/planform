"""Deterministic image measurements. Pixels only: no real-world dimension is implied."""

import cv2
import numpy as np

SHARPNESS_WIDTH = 1024


def to_gray(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)


def fit(img: np.ndarray, long_side: int) -> np.ndarray:
    h, w = img.shape[:2]
    s = long_side / max(h, w)
    if s >= 1:
        return img
    return cv2.resize(img, (max(1, round(w * s)), max(1, round(h * s))), interpolation=cv2.INTER_AREA)


def sharpness(gray: np.ndarray) -> float:
    return float(cv2.Laplacian(fit(gray, SHARPNESS_WIDTH), cv2.CV_64F).var())


def contrast(gray: np.ndarray) -> float:
    # Not gray.std(): NumPy would build float64 copies eight times the size of the image.
    return float(cv2.meanStdDev(gray)[1][0, 0])


def ink_ratio(gray: np.ndarray) -> float:
    """Share of the minority Otsu class, so a blueprint with light lines on dark reads the same as ink on paper."""
    _, mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    r = float(np.count_nonzero(mask)) / mask.size
    return min(r, 1 - r)


def skew_degrees(gray: np.ndarray) -> float | None:
    """Rotation of the dominant near-axis lines, or None when the lines do not agree."""
    g = fit(gray, 1600)
    edges = cv2.Canny(g, 60, 180)
    segs = cv2.HoughLinesP(edges, 1, np.pi / 1800, threshold=80, minLineLength=max(g.shape) // 12, maxLineGap=4)
    if segs is None or len(segs) < 6:
        return None
    s = segs.reshape(-1, 4).astype(np.float64)
    dx, dy = s[:, 2] - s[:, 0], s[:, 3] - s[:, 1]
    length = np.hypot(dx, dy)
    # Fold onto [-45, 45): walls run along both axes.
    angle = (np.degrees(np.arctan2(dy, dx)) + 45) % 90 - 45
    keep = np.abs(angle) < 15
    if keep.sum() < 6 or length[keep].sum() < 0.5 * length.sum():
        return None
    a, w = angle[keep], length[keep]
    order = np.argsort(a)
    cum = np.cumsum(w[order])
    median = float(a[order][np.searchsorted(cum, cum[-1] / 2)])
    if w[np.abs(a - median) < 1.0].sum() < 0.5 * w.sum():
        return None
    return round(median, 2)
