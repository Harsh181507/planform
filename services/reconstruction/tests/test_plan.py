import math
import time

import numpy as np
import pytest
from PIL import Image

from planform_recon.plan.evaluate import run_dxf, run_raster
from planform_recon.plan.synthetic import PLANS, TWO_BED, Style, random_case, render, write_dxf
from planform_recon.plan.vectorize import vectorize, vectorize_raster
from planform_recon.tasks import plan as task

STYLES = {
    "clean": Style(), "small": Style(ppm=50, line=1), "outlined": Style(hollow=True), "turned": Style(angle=-4),
    "scan": Style(blur=1, noise=10, shading=True, jpeg=75), "dark": Style(invert=True), "border": Style(border=True, stairs=True),
}


@pytest.mark.parametrize("style", STYLES.values(), ids=STYLES.keys())
@pytest.mark.parametrize("name", PLANS)
def test_known_plans_are_recovered(name, style):
    s = run_raster(PLANS[name], style)
    assert (s.found, s.extra) == (s.walls, 0)
    assert (s.openings_found, s.openings_extra, s.kind_right) == (s.openings, 0, s.openings)
    assert max(s.length_err_cm) < 2 and max(s.position_err_cm) < 2 and max(s.thickness_err_cm) < 2.5 and max(s.width_err_cm) < 3


@pytest.mark.parametrize("layers", [True, False])
@pytest.mark.parametrize("name", PLANS)
def test_cad_plans_are_recovered(name, layers):
    s = run_dxf(PLANS[name], layers)
    assert (s.found, s.extra, s.openings_found, s.kind_right) == (s.walls, 0, s.openings, s.openings)
    assert max(s.length_err_cm) < 1.5


def test_regression_floor_on_random_plans():
    """Not an accuracy claim. Stops a change from quietly making unseen drawings worse."""
    scores = [run_raster(t, s) for t, s in (random_case(i) for i in range(7000, 7012)) if not s.hollow]
    assert sum(s.found for s in scores) >= 0.97 * sum(s.walls for s in scores)
    assert sum(s.openings_found for s in scores) >= 0.95 * sum(s.openings for s in scores)


def test_walls_stay_axis_aligned_and_meet_exactly():
    plan, _, _ = vectorize_raster(render(TWO_BED, Style())[0])
    assert all(w.axis for w in plan.walls)
    for w in plan.walls:
        for p in (w.start, w.end):
            assert any(o is not w and min(abs(p[0] - o.start[0]), abs(p[1] - o.start[1])) < 1e-6 for o in plan.walls)


def test_openings_lie_inside_their_walls_without_overlap():
    for seed in range(7100, 7106):
        plan, _, _ = vectorize_raster(render(*random_case(seed))[0])
        for w in plan.walls:
            edge = 0.0
            for o in sorted(w.openings, key=lambda x: x.offset):
                assert o.offset - o.width / 2 >= edge - 1e-6
                edge = o.offset + o.width / 2
            assert edge <= w.length + 1e-6


def test_door_swing_is_read():
    plan, _, _ = vectorize_raster(render(TWO_BED, Style())[0])
    doors = [o for w in plan.walls for o in w.openings if o.kind == "door"]
    assert len(doors) == 4 and all(d.hinge in ("start", "end") and d.side in ("left", "right") for d in doors)


def test_dxf_units_become_a_calibration(tmp_path):
    write_dxf(TWO_BED, str(tmp_path / "p.dxf"))
    r = vectorize(None, str(tmp_path / "p.dxf"), "image/vnd.dxf")["plan"]
    c = r["suggestedCalibration"]
    k = c["distanceMeters"] / math.dist(c["pointA"], c["pointB"])
    longest = max(math.dist(w["start"], w["end"]) for w in r["geometry"]["walls"]) * k
    assert c["source"] == "file-units" and longest == pytest.approx(10.4, abs=0.01)


@pytest.mark.parametrize("img", [
    np.full((600, 800, 3), 255, np.uint8), np.zeros((600, 800, 3), np.uint8),
    np.random.default_rng(1).integers(0, 255, (700, 900, 3), dtype=np.uint8),
], ids=["blank", "black", "noise"])
def test_drawings_without_walls_say_so(img):
    r = vectorize_raster(img)[0]
    assert r.mode == "none" and r.walls == [] and r.warnings[0]["code"] == "NO_WALLS"


def test_photographs_do_not_take_forever():
    r = np.random.default_rng(3)
    small = r.integers(0, 255, (60, 80, 3), dtype=np.uint8)
    img = np.asarray(Image.fromarray(small).resize((2400, 1800), Image.BICUBIC))
    start = time.monotonic()
    vectorize_raster(img)
    assert time.monotonic() - start < 40


def test_task_writes_the_image_the_coordinates_refer_to(tmp_path):
    Image.fromarray(render(TWO_BED, Style(angle=3))[0]).save(tmp_path / "p.png")
    stages = []
    r = task.run(str(tmp_path / "p.png"), "image/png", str(tmp_path), lambda s, p, t: stages.append(s))
    assert stages == ["ANALYZING", "SEGMENTING", "EXPORTING"] and abs(r["rotationDegrees"] - 3) < 0.2
    with Image.open(tmp_path / "plan.webp") as im:
        assert im.size == (r["imageWidth"], r["imageHeight"])
        gray = np.asarray(im.convert("L"))
    for w in r["geometry"]["walls"]:
        if any(o["wallId"] == w["id"] for o in r["geometry"]["openings"]):
            continue
        x, y = ((w["start"][i] + w["end"][i]) / 2 for i in (0, 1))
        assert gray[int(y), int(x)] < 100


@pytest.mark.parametrize("ppm", [60, 100, 160])
@pytest.mark.parametrize("name", ["two-bed", "family", "studio"])
def test_heavy_glazing_is_a_window_and_not_a_wall(name, ppm):
    s = run_raster(PLANS[name], Style(glazing=True, ppm=ppm))
    assert (s.found, s.extra) == (s.walls, 0)
    assert s.openings_found == s.openings and s.kind_right == s.openings
    assert max(s.position_err_cm) < 2


def test_a_panel_inside_the_building_is_a_sliding_door():
    import cv2

    img, to_px = render(TWO_BED, Style(clutter=False))
    # Fill the bathroom door's gap with a panel, and remove its swing.
    (x0, y0), (x1, y1) = to_px(3.1, 4.8 + 0.9), to_px(3.1, 4.8 + 1.7)
    cv2.rectangle(img, (int(x0 + 7), int(y0 - 4)), (int(x0 + 95), int(y1 + 10)), (255, 255, 255), -1)
    cv2.rectangle(img, (int(x0 - 95), int(y0 - 4)), (int(x0 - 7), int(y1 + 10)), (255, 255, 255), -1)
    cv2.line(img, (int(x0), int(y0)), (int(x1), int(y1)), (0, 0, 0), 5)
    plan, _, _ = vectorize_raster(img)
    panels = [o for w in plan.walls for o in w.openings if o.panel]
    assert [o.kind for o in panels] == ["door"]


def test_a_long_row_of_panes_is_one_window_and_an_empty_gap_is_not():
    import cv2

    def draw(lines):
        img = np.full((800, 1200, 3), 255, np.uint8)
        cv2.rectangle(img, (160, 70), (1035, 700), (0, 0, 0), 12)
        # 350 px, far wider than sixteen wall thicknesses, so no door.
        cv2.rectangle(img, (650, 60), (1000, 80), (255, 255, 255), -1)
        for y in lines:
            cv2.line(img, (644, y), (1006, y), (0, 0, 0), 1)
        plan = vectorize_raster(img)[0]
        return [o for w in plan.walls for o in w.openings]

    found = draw((65, 70, 75))
    assert [o.kind for o in found] == ["window"] and abs(found[0].width - 350) < 8
    assert draw(()) == []
