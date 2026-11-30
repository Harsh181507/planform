"""Writes the files the browser tests upload. Usage: python -m tests.make_fixtures <dir>"""

import sys
from pathlib import Path

import ezdxf
from PIL import Image

from .conftest import draw_plan

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
Image.fromarray(draw_plan(3.0)).save(out / "plan-skewed.png")
doc = ezdxf.new(units=4)
msp = doc.modelspace()
msp.add_lwpolyline([(0, 0), (8000, 0), (8000, 5000), (0, 5000)], close=True)
msp.add_line((4200, 0), (4200, 5000))
doc.saveas(out / "plan.dxf")

from planform_recon.plan.synthetic import TWO_BED, Style, render, write_dxf  # noqa: E402

Image.fromarray(render(TWO_BED, Style())[0]).save(out / "two-bed.png")
write_dxf(TWO_BED, str(out / "two-bed.dxf"))
Image.new("RGB", (1300, 900), "white").save(out / "blank.png")
