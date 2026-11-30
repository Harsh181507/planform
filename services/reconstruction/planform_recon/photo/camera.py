from dataclasses import dataclass

import numpy as np

DEFAULT_FOV = 66.0  # degrees across, typical of a phone's main camera
NOMINAL_CAMERA_HEIGHT = 1.5


@dataclass(frozen=True)
class Camera:
    """Pinhole. X right, Y down, Z forward."""
    f: float
    cx: float
    cy: float
    known: bool  # focal length came from the file

    def rays(self, w: int, h: int, scale: float = 1.0) -> np.ndarray:
        """Directions with Z = 1 for each pixel of an image whose sides are `scale` times the original's."""
        x = (np.arange(w) + 0.5) / scale
        y = (np.arange(h) + 0.5) / scale
        X, Y = np.meshgrid((x - self.cx) / self.f, (y - self.cy) / self.f)
        return np.dstack([X, Y, np.ones_like(X)])

    def ray(self, u: float, v: float) -> np.ndarray:
        return np.array([(u - self.cx) / self.f, (v - self.cy) / self.f, 1.0])


def from_image(w: int, h: int, focal_35mm: float | None) -> Camera:
    if focal_35mm and 8 <= focal_35mm <= 200:
        # The 35 mm equivalent is defined on the diagonal of a 36 x 24 frame.
        return Camera(focal_35mm / 43.27 * float(np.hypot(w, h)), w / 2, h / 2, True)
    return Camera(max(w, h) / 2 / np.tan(np.radians(DEFAULT_FOV / 2)), w / 2, h / 2, False)


def focal_from_exif(path: str) -> float | None:
    from PIL import Image

    try:
        with Image.open(path) as im:
            v = im.getexif().get_ifd(0x8769).get(0xA405)
            return float(v) if v else None
    except (OSError, ValueError, TypeError, SyntaxError):
        return None
