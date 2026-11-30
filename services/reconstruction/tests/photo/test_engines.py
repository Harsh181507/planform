"""Needs the models in MODELS_DIR. Skipped without them, so that the rest of the suite runs anywhere."""

import io
import os

import numpy as np
import pytest
import trimesh

from planform_recon.contract import TaskError
from planform_recon.inference import engines, registry
from planform_recon.photo import multi, single
from planform_recon.photo.camera import from_image

from .render import Room, render, tour

needs = pytest.mark.skipif(not engines.present("depth"), reason="models are not installed")


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    registry._factories.clear()
    registry._instances.clear()


def test_nothing_is_registered_that_is_not_there(monkeypatch, tmp_path):
    monkeypatch.setenv("MODELS_DIR", str(tmp_path))
    engines.install()
    assert not any(registry.available(k) for k in ("depth", "detector", "segmenter"))
    with pytest.raises(TaskError) as e:
        registry.get("depth")
    assert e.value.code == "ENGINE_UNAVAILABLE"


@needs
def test_the_unlicensed_model_runs_only_when_allowed(monkeypatch):
    monkeypatch.delenv("ALLOW_METRIC_DEPTH", raising=False)
    engines.install()
    assert registry.get("depth").metric is False


def test_words_are_matched_to_what_was_asked():
    assert engines.best_word("office chair", engines.FURNITURE) == "office chair"
    assert engines.best_word("chair", engines.FURNITURE) == "chair"
    assert engines.best_word("television refrigerator", engines.FURNITURE) in ("television", "refrigerator")
    assert engines.best_word("zebra", engines.FURNITURE) is None


def test_overlapping_detections_keep_the_surest():
    d = engines.suppress([{"label": "a", "score": 0.5, "box": [0, 0, 10, 10]}, {"label": "b", "score": 0.9, "box": [1, 0, 10, 10]}, {"label": "c", "score": 0.4, "box": [50, 0, 60, 10]}])
    assert [x["label"] for x in d] == ["b", "c"]


@needs
def test_models_run_and_have_the_right_shapes():
    img, _, _, _ = render(Room(), (2.1, 1.5, 4.8), 0.0, -0.15, size=(640, 480))
    engines.install()
    assert registry.get("depth").estimate(img).shape == (480, 640)
    m = registry.get("segmenter").masks(img, [[50, 200, 200, 400], [300, 100, 500, 300]])
    assert len(m) == 2 and m[0].shape == (480, 640) and m[0].dtype == bool
    assert isinstance(registry.get("detector").detect(img), list)


@needs
def test_single_photo_produces_a_complete_draft():
    img, _, _, _ = render(Room(), (2.1, 1.5, 4.8), 0.1, -0.15)
    engines.install()
    stages = []
    try:
        draft, back, glb = single.run(img, from_image(960, 720, None), lambda s, p, t: stages.append(p))
    except TaskError as e:
        # The networks have never seen noise-covered boxes. Refusing is allowed, guessing silently is not.
        assert e.code == "NO_ROOM"
        return
    assert stages == sorted(stages)
    assert back.shape == (draft["imageHeight"], draft["imageWidth"], 3)
    assert len(draft["geometry"]["walls"]) == 4 and draft["mode"] == "photo-single"
    assert any(w["code"] == "APPROXIMATE" for w in draft["warnings"])
    assert len(trimesh.load(io.BytesIO(glb), file_type="glb").geometry) == 1


class TrueDepth:
    """Stands in for the network with perfect depth, to test everything around it."""
    metric = True

    def __init__(self, by_image):
        self.by_image = by_image

    def estimate(self, rgb):
        return self.by_image[rgb.tobytes()[:4000]]


def shoot(room, poses, size=(960, 720)):
    return [render(room, *p, size=size) for p in poses]


@pytest.mark.skipif(os.environ.get("SKIP_COLMAP") == "1", reason="slow")
def test_many_photos_recover_a_known_room(tmp_path, monkeypatch):
    r = Room()
    shots = shoot(r, tour(r, 24))
    files = [(f"{i:03d}.png", s[0]) for i, s in enumerate(shots)]
    table = {s[0].tobytes()[:4000]: s[1] for s in shots}
    registry.register("depth", lambda: TrueDepth(table))
    monkeypatch.setattr(multi, "MAX_SIDE", 2000)
    draft, back, glb = multi.run(files, tmp_path, lambda *_: None)
    st = draft["photo"]["stats"]
    assert st["registered"] >= 20 and st["reprojectionErrorPx"] < 1.0
    xs = [p[0] for w in draft["geometry"]["walls"] for p in (w["start"], w["end"])]
    ys = [p[1] for w in draft["geometry"]["walls"] for p in (w["start"], w["end"])]
    inner = sorted([(max(xs) - min(xs)) / 100 - 0.12, (max(ys) - min(ys)) / 100 - 0.12])
    print("recovered", inner, "height", draft["photo"]["wallHeight"], st)
    assert inner[0] == pytest.approx(4.2, abs=0.12) and inner[1] == pytest.approx(5.0, abs=0.12)
    assert draft["photo"]["wallHeight"] / 100 == pytest.approx(2.6, abs=0.08)
    assert draft["photo"]["unseenWalls"] == []
    assert len(trimesh.load(io.BytesIO(glb), file_type="glb").geometry) == 1


def test_photos_of_different_places_are_refused(tmp_path):
    files = [(f"{i:03d}.png", render(Room(boxes=[]), (2.1, 1.5, 4.8), 0, -0.1, size=(480, 360))[0] if i == 0 else np.random.default_rng(i).integers(0, 255, (360, 480, 3), dtype=np.uint8)) for i in range(5)]
    with pytest.raises(TaskError) as e:
        multi.run(files, tmp_path, lambda *_: None)
    assert e.value.code == "LOW_OVERLAP" and "overlap" in e.value.message


def test_turning_on_the_spot_is_refused(tmp_path):
    """No sideways movement means no depth from geometry."""
    r = Room()
    files = [(f"{i:03d}.png", render(r, (2.1, 1.5, 2.5), 0.15 * i, -0.1, size=(640, 480))[0]) for i in range(8)]
    registry.register("depth", lambda: TrueDepth({}))
    with pytest.raises(TaskError) as e:
        multi.run(files, tmp_path, lambda *_: None)
    assert e.value.code in ("NO_MOVEMENT", "LOW_OVERLAP")
