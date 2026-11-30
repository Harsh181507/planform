"""From pixels to a clean ink mask."""

import cv2
import numpy as np

from ..imaging import metrics as met

MAX_SIDE = 3200
MIN_SIDE = 1200
MIN_SKEW = 0.1


def normalise_size(rgb: np.ndarray) -> np.ndarray:
    """Small drawings are enlarged: edge positions are then found to better than one original pixel."""
    long = max(rgb.shape[:2])
    if long < MIN_SIDE:
        f = min(4.0, MIN_SIDE / long)
        return cv2.resize(rgb, None, fx=f, fy=f, interpolation=cv2.INTER_CUBIC)
    return met.fit(rgb, MAX_SIDE)


def deskew(rgb: np.ndarray) -> tuple[np.ndarray, float]:
    """Squares the drawing up. Returns the rotation applied, in degrees."""
    skew = met.skew_degrees(met.to_gray(rgb))
    if skew is None or abs(skew) < MIN_SKEW:
        return rgb, 0.0
    h, w = rgb.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), skew, 1.0)
    cos, sin = abs(m[0, 0]), abs(m[0, 1])
    nw, nh = round(h * sin + w * cos), round(h * cos + w * sin)
    m[0, 2] += nw / 2 - w / 2
    m[1, 2] += nh / 2 - h / 2
    border = [int(v) for v in np.median(np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]), axis=0)]
    out = cv2.warpAffine(rgb, m, (nw, nh), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=border)
    return out, float(skew)


def ink_masks(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Solid ink, and solid ink plus faint thin lines. Handles light-on-dark drawings, uneven lighting and scan noise."""
    gray = met.to_gray(rgb)
    if np.median(gray) < 110:
        gray = 255 - gray
    # Divide out the paper: its brightness is what remains after everything dark and narrow is closed over.
    h, w = gray.shape
    f = 800 / max(h, w)
    small = cv2.resize(gray, None, fx=f, fy=f, interpolation=cv2.INTER_AREA) if f < 1 else gray
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (61, 61))
    paper = cv2.GaussianBlur(cv2.morphologyEx(small, cv2.MORPH_CLOSE, k), (0, 0), 15)
    paper = cv2.resize(paper, (w, h), interpolation=cv2.INTER_LINEAR)
    flat = np.clip(gray.astype(np.float32) / np.maximum(paper, 1) * 255, 0, 255).astype(np.uint8)
    sigma = 1.4826 * float(np.median(np.abs(flat.astype(np.int16) - cv2.medianBlur(flat, 5).astype(np.int16))))
    # A line one pixel wide and softly scanned never gets dark, but it is always darker than what is beside it.
    hat = cv2.morphologyEx(flat, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17)))
    fine = _drop_specks(hat > max(18.0, 5 * sigma), 14)
    flat = cv2.medianBlur(flat, 3) if _noisy(flat) else flat
    t, _ = cv2.threshold(flat, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    ink = flat < min(max(t, 60), 225)
    ink = _drop_specks(ink, 6)
    return ink, fine | ink


def _noisy(flat: np.ndarray) -> bool:
    """Many isolated dark pixels means scanner noise. A median would otherwise only erode thin lines."""
    dark = (flat < 128).astype(np.uint8)
    near = cv2.filter2D(dark, cv2.CV_16S, np.ones((3, 3), np.int16), borderType=cv2.BORDER_CONSTANT)
    alone = np.count_nonzero((dark == 1) & (near == 1))
    return alone > 0.02 * max(1, np.count_nonzero(dark))


def _drop_specks(ink: np.ndarray, least: int) -> np.ndarray:
    n, labels, stats, _ = cv2.connectedComponentsWithStats(ink.astype(np.uint8), connectivity=8)
    keep = stats[:, cv2.CC_STAT_AREA] >= least
    keep[0] = False
    return keep[labels]


def run_lengths(mask: np.ndarray) -> np.ndarray:
    """For every set pixel, the length of the horizontal run it belongs to."""
    h, w = mask.shape
    padded = np.zeros((h, w + 2), np.int8)
    padded[:, 1:-1] = mask
    d = np.diff(padded, axis=1).ravel()
    starts, ends = np.flatnonzero(d == 1), np.flatnonzero(d == -1)
    out = np.zeros(h * w, np.int32)
    out[mask.ravel()] = np.repeat(ends - starts, ends - starts)
    return out.reshape(h, w)


def stroke_width(mask: np.ndarray) -> np.ndarray:
    return np.minimum(run_lengths(mask), run_lengths(mask.T).T)
