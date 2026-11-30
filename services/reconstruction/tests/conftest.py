import cv2
import numpy as np
import pytest
from PIL import Image


def draw_plan(angle: float = 0.0, size=(1400, 1000)) -> np.ndarray:
    """A two-room plan with thick walls, drawn at a known rotation."""
    w, h = size
    img = np.full((h, w, 3), 255, np.uint8)
    walls = [((150, 150), (1250, 150)), ((1250, 150), (1250, 850)), ((1250, 850), (150, 850)), ((150, 850), (150, 150)), ((700, 150), (700, 600))]
    for a, b in walls:
        cv2.line(img, a, b, (0, 0, 0), 18)
    m = cv2.getRotationMatrix2D((w / 2, h / 2), -angle, 1)  # OpenCV is counter-clockwise; image angles run clockwise
    return cv2.warpAffine(img, m, (w, h), borderValue=(255, 255, 255))


@pytest.fixture
def plan_png(tmp_path):
    p = tmp_path / "plan.png"
    Image.fromarray(draw_plan()).save(p)
    return p


@pytest.fixture
def dxf_file(tmp_path):
    import ezdxf

    doc = ezdxf.new(units=4)  # millimetres
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (8000, 0), (8000, 5000), (0, 5000)], close=True)
    block = doc.blocks.new("DOOR")
    block.add_line((0, 0), (900, 0))
    msp.add_blockref("DOOR", (1000, 0))
    p = tmp_path / "plan.dxf"
    doc.saveas(p)
    return p
