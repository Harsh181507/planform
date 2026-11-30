import numpy as np
import pytest

from planform_recon.photo import layout as lay
from planform_recon.photo import multi, room, single
from planform_recon.photo.camera import Camera, from_image
from planform_recon.photo.cloud import resize_to

from .render import Room, render

CAM = from_image(960, 720, None)


def measured(eye, yaw, pitch, depth_of=lambda z: z, hide_objects=True, r=Room()):
    _, z, obj, _ = render(r, eye, yaw, pitch)
    d, s = resize_to(depth_of(z), single.WORK)
    import cv2
    hide = cv2.resize(obj.astype(np.uint8), (d.shape[1], d.shape[0]), interpolation=cv2.INTER_NEAREST) > 0 if hide_objects else None
    return single.fit_metric(d, CAM, s, hide)[0]


def spans(l):
    return sorted([l.sides["right"].offset - l.sides["left"].offset, l.sides["front"].offset - l.sides["back"].offset])


def test_focal_length_from_the_35mm_equivalent():
    c = from_image(4000, 3000, 26)
    assert c.known and c.f == pytest.approx(26 / 43.27 * 5000, rel=1e-3)
    assert not from_image(4000, 3000, None).known and not from_image(10, 10, 9000).known


@pytest.mark.parametrize("yaw,pitch", [(0.0, -0.15), (0.35, -0.2), (-0.5, -0.1), (0.8, -0.25)])
def test_walls_floor_and_tilt_from_true_depth(yaw, pitch):
    l = measured((2.2, 1.5, 4.3), yaw, pitch)
    assert -l.floor == pytest.approx(1.5, abs=0.03)
    assert l.axes[1] @ np.array([0, -np.cos(pitch), np.sin(pitch)]) > np.cos(np.radians(1.5))
    # The far wall is 4.3 m away and always in view.
    far = [abs(s.offset) for s in l.sides.values() if s.observed]
    assert min(abs(v - 4.3) for v in far) < 0.06


def test_a_wide_view_gives_the_room_width():
    l = measured((2.1, 1.5, 4.8), 0.0, -0.15)
    seen = [n for n, s in l.sides.items() if s.observed]
    assert len(seen) == 3
    assert min(abs(v - 4.2) for v in spans(l)) < 0.06
    assert l.planarity > 0.9


def test_ceiling_is_found_when_visible_and_not_invented_otherwise():
    assert measured((2.1, 1.4, 4.8), 0, 0.1).ceiling is not None
    low = measured((2.1, 1.5, 2.2), 0, -0.6)
    assert low is None or low.ceiling is None


def test_walls_behind_the_camera_are_marked_unseen():
    l = measured((2.1, 1.5, 4.8), 0.0, -0.15)
    unseen = [s for s in l.sides.values() if not s.observed]
    assert len(unseen) == 1 and unseen[0].support == 0


def test_noisy_and_rippled_depth_still_fits():
    rng = np.random.default_rng(0)
    def bad(z):
        h, w = z.shape
        yy, xx = np.mgrid[0:h, 0:w]
        return (z * (1 + 0.015 * np.sin(xx / 60) * np.cos(yy / 45)) + rng.normal(0, 0.01, z.shape)).astype(np.float32)
    l = measured((2.1, 1.5, 4.8), 0.2, -0.15, bad)
    assert -l.floor == pytest.approx(1.5, abs=0.08)


def test_relative_depth_recovers_shape_up_to_the_camera_height():
    _, z, obj, _ = render(Room(), (2.1, 1.5, 4.8), 0.0, -0.15)
    disparity = 37.0 * (1 / z) + 5.0  # an unknown scale and offset
    d, s = resize_to(disparity.astype(np.float32), single.WORK)
    l, _ = single.solve_relative(d, CAM, s, None)
    assert l is not None and -l.floor == pytest.approx(1.5, abs=0.02)
    assert min(abs(v / 4.2 - 1) for v in spans(l)) < 0.15


def test_robust_alignment_ignores_outliers():
    rng = np.random.default_rng(1)
    x = rng.uniform(1, 6, 300)
    y = 0.7 * x + 0.3 + rng.normal(0, 0.01, 300)
    y[:60] = rng.uniform(0.1, 9, 60)
    a, b, _ = multi.align(x, y)
    assert a == pytest.approx(0.7, abs=0.02) and b == pytest.approx(0.3, abs=0.06)


def flat_layout():
    side = lambda o: lay.Side(o, True, 1.0)  # noqa: E731
    return lay.Layout(np.eye(3), 0.0, 2.6, {"left": side(0.0), "right": side(4.2), "back": side(0.0), "front": side(5.0)}, 1.0)


def test_draft_matches_the_layout_in_pixels():
    l = flat_layout()
    f = room.Found("window", 0.8, np.array([1.0, 0.9, 0.0]), np.array([2.4, 2.1, 0.0]), "back")
    d = room.Found("door", 0.7, np.array([4.2, 0.05, 1.0]), np.array([4.2, 2.1, 1.9]), "right")
    draft = room.build_draft(l, [f, d], room.Colors("#ff0000"), 0.65, "photo-single", {}, "metric-model")
    w = {tuple(x["start"] + x["end"]): x for x in draft["geometry"]["walls"]}
    assert (94.0, 94.0, 526.0, 94.0) in w  # inner faces are 4.2 m apart
    win, door = sorted(draft["geometry"]["openings"], key=lambda o: o["kind"], reverse=True)
    assert (win["offset"], win["width"], win["sill"], win["height"]) == (pytest.approx(176), pytest.approx(140), pytest.approx(90), pytest.approx(120))
    assert door["sill"] == 0 and door["offset"] == pytest.approx(151)
    assert draft["photo"]["wallHeight"] == 260 and all(x["confidence"] <= 0.65 for x in draft["geometry"]["walls"])


def test_openings_are_kept_inside_walls_and_apart():
    l = flat_layout()
    many = [room.Found("window", 0.9 - i * 0.1, np.array([x0, 1.0, 0.0]), np.array([x1, 2.0, 0.0]), "back") for i, (x0, x1) in enumerate([(-1, 1), (0.5, 2), (3, 9)])]
    o = room.build_draft(l, many, room.Colors(), 0.9, "photo-multi", {}, "x")["geometry"]["openings"]
    edges = sorted((x["offset"] - x["width"] / 2, x["offset"] + x["width"] / 2) for x in o)
    assert len(o) == 2 and edges[0][0] >= 0 and edges[-1][1] <= 432 + 1e-6


def test_a_ray_through_a_window_lands_on_the_right_wall():
    l = flat_layout()
    eye = np.array([2.1, 1.5, 4.0])
    pts = np.array([[x, y, 0.0] for x in np.linspace(1, 2, 12) for y in np.linspace(1, 2, 12)])
    f = room.opening_on_wall(l, eye, pts - eye, "window", 0.5)
    assert f.wall == "back" and f.lo[0] == pytest.approx(1.0, abs=0.1) and f.hi[1] == pytest.approx(2.0, abs=0.1)


@pytest.mark.parametrize("wall,center,turn", [("back", (2, 0.5), 0), ("front", (2, 4.5), np.pi), ("left", (0.5, 2.5), np.pi / 2), ("right", (3.7, 2.5), -np.pi / 2)])
def test_furniture_stands_with_its_back_to_the_nearest_wall(wall, center, turn):
    l = flat_layout()
    x, z = center
    f = room.Found("sofa", 0.9, np.array([x - 0.45, 0, z - 0.45]), np.array([x + 0.45, 0.8, z + 0.45]))
    o = room.build_draft(l, [f], room.Colors(), 0.9, "photo-multi", {}, "x")["photo"]["objects"][0]
    assert o["catalogItemId"] == "sofa-3" and o["turn"] == pytest.approx(turn, abs=1e-3)


def test_lone_sightings_and_things_in_the_same_place_are_dropped():
    a = room.Found("sofa", 0.8, np.array([1.0, 0, 1.0]), np.array([3.0, 0.9, 2.0]), views=3)
    b = room.Found("desk", 0.5, np.array([1.2, 0, 1.1]), np.array([2.8, 0.7, 1.9]), views=2)
    c = room.Found("chair", 0.9, np.array([3.5, 0, 3.0]), np.array([4.0, 0.9, 3.5]), views=1)
    rug = room.Found("rug", 0.5, np.array([0.5, 0, 0.5]), np.array([3.5, 0.02, 2.5]), views=2)
    assert {f.label for f in room.settle([a, b, c, rug], 2)} == {"sofa", "rug"}
    assert {f.label for f in room.settle([a, c], 1)} == {"sofa", "chair"}


def test_one_thing_seen_twice_is_one_thing():
    a = room.Found("chair", 0.8, np.array([1.0, 0, 1.0]), np.array([1.5, 0.9, 1.5]))
    b = room.Found("chair", 0.6, np.array([1.1, 0, 1.05]), np.array([1.6, 0.9, 1.5]))
    c = room.Found("chair", 0.7, np.array([3.0, 0, 3.0]), np.array([3.5, 0.9, 3.5]))
    assert sorted(f.views for f in room.merge([a, b, c])) == [1, 2]
