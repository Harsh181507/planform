import struct
import zlib

import numpy as np
import pytest
from PIL import Image

from planform_recon.contract import TaskError
from planform_recon.imaging import metrics
from planform_recon.tasks import ingest

from .conftest import draw_plan


def run(path, mime, out, source="FLOOR_PLAN"):
    stages = []
    r = ingest.run(str(path), mime, source, str(out), lambda s, p, t: stages.append((s, p)))
    assert [p for _, p in stages] == sorted(p for _, p in stages)
    return r


def codes(r):
    return {w["code"] for w in r["warnings"]}


def test_clean_plan_has_no_warnings_and_writes_previews(plan_png, tmp_path):
    r = run(plan_png, "image/png", tmp_path)
    assert (r["kind"], r["widthPx"], r["heightPx"]) == ("raster", 1400, 1000)
    assert r["warnings"] == []
    assert abs(r["skewDegrees"]) < 0.1
    with Image.open(tmp_path / "thumbnail.webp") as t:
        assert (t.format, max(t.size)) == ("WEBP", 480)
    with Image.open(tmp_path / "preview.webp") as t:
        assert t.size == (1400, 1000)


@pytest.mark.parametrize("angle", [-4.0, -1.5, 2.0, 6.0])
def test_skew_is_measured_with_the_right_sign(angle):
    assert metrics.skew_degrees(metrics.to_gray(draw_plan(angle))) == pytest.approx(angle, abs=0.25)


def test_skew_is_unknown_without_lines():
    noise = np.random.default_rng(0).integers(0, 255, (800, 800), dtype=np.uint8)
    blank = np.full((800, 800), 255, np.uint8)
    assert metrics.skew_degrees(blank) is None
    assert metrics.skew_degrees(noise) is None


def test_ink_ratio_ignores_polarity():
    g = metrics.to_gray(draw_plan())
    assert metrics.ink_ratio(g) == pytest.approx(metrics.ink_ratio(255 - g), abs=0.01)


def test_problems_become_warnings(tmp_path):
    import cv2

    soft = cv2.GaussianBlur(cv2.resize(draw_plan(), (600, 430)), (0, 0), 6)
    Image.fromarray(soft).save(tmp_path / "soft.png")
    assert {"LOW_RESOLUTION", "BLURRY"} <= codes(run(tmp_path / "soft.png", "image/png", tmp_path))
    Image.fromarray(draw_plan(5)).save(tmp_path / "turned.png")
    assert codes(run(tmp_path / "turned.png", "image/png", tmp_path)) == {"SKEWED"}


def test_heavy_blur_leaves_skew_unknown_instead_of_guessing():
    import cv2

    soft = cv2.GaussianBlur(cv2.resize(draw_plan(5), (600, 430)), (0, 0), 6)
    assert metrics.skew_degrees(metrics.to_gray(soft)) is None


def test_photos_are_not_judged_as_plans(tmp_path):
    Image.fromarray(draw_plan(5)).save(tmp_path / "x.jpg")
    r = run(tmp_path / "x.jpg", "image/jpeg", tmp_path, "ROOM_PHOTOS")
    assert r["skewDegrees"] is None and r["inkRatio"] is None and "SKEWED" not in codes(r)


def test_exif_rotation_is_applied(tmp_path):
    exif = Image.Exif()
    exif[0x0112] = 6
    Image.new("RGB", (400, 200), "red").save(tmp_path / "x.jpg", exif=exif)
    r = run(tmp_path / "x.jpg", "image/jpeg", tmp_path, "ROOM_PHOTOS")
    assert (r["widthPx"], r["heightPx"]) == (200, 400)


def test_previews_carry_no_exif(tmp_path):
    exif = Image.Exif()
    exif[0x010F] = "Camera"
    Image.new("RGB", (400, 200), "red").save(tmp_path / "x.jpg", exif=exif)
    run(tmp_path / "x.jpg", "image/jpeg", tmp_path, "ROOM_PHOTOS")
    with Image.open(tmp_path / "preview.webp") as p:
        assert not p.getexif()


def test_transparency_reads_as_paper(tmp_path):
    img = Image.new("RGBA", (900, 900), (0, 0, 0, 0))
    img.paste((0, 0, 0, 255), (100, 100, 800, 130))
    img.save(tmp_path / "x.png")
    run(tmp_path / "x.png", "image/png", tmp_path)
    with Image.open(tmp_path / "preview.webp") as p:
        assert min(p.convert("RGB").getpixel((5, 5))) > 245


def test_sixteen_bit_greyscale_keeps_its_range(tmp_path):
    a = np.full((900, 900), 65535, np.uint16)
    a[200:260, 100:800] = 0
    a[400:460, 100:800] = 32768
    Image.fromarray(a).save(tmp_path / "x.png")
    run(tmp_path / "x.png", "image/png", tmp_path)
    with Image.open(tmp_path / "preview.webp") as p:
        assert p.convert("L").getpixel((400, 430)) == pytest.approx(128, abs=6)


def bomb() -> bytes:
    """A few kilobytes that claim 60000 x 60000 pixels."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    head = struct.pack(">IIBBBBB", 60000, 60000, 8, 0, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(b"\0" * 10000)) + chunk(b"IEND", b"")


def test_bad_files_are_refused_with_a_reason(tmp_path, plan_png):
    cases = {
        "bomb.png": (bomb(), "image/png", "TOO_MANY_PIXELS"),
        "cut.png": (plan_png.read_bytes()[:400], "image/png", "UNREADABLE"),
        "lie.jpg": (plan_png.read_bytes(), "image/jpeg", "UNREADABLE"),
        "bad.pdf": (b"%PDF-1.7\nnope", "application/pdf", "UNREADABLE"),
        "bad.dxf": (b"  0\nSECTION\n  2\nENT", "image/vnd.dxf", None),
    }
    for name, (data, mime, code) in cases.items():
        p = tmp_path / name
        p.write_bytes(data)
        with pytest.raises(TaskError) as e:
            run(p, mime, tmp_path)
        assert e.value.retryable is False, name
        assert code is None or e.value.code == code, name


def test_pdf_first_page_is_rendered(tmp_path):
    page = Image.fromarray(draw_plan())
    page.save(tmp_path / "x.pdf", save_all=True, append_images=[page])
    r = run(tmp_path / "x.pdf", "application/pdf", tmp_path)
    assert (r["kind"], r["pageCount"], max(r["widthPx"], r["heightPx"])) == ("pdf", 2, 3000)
    assert codes(r) == {"MULTI_PAGE"}


def test_dxf_extents_units_and_blocks(dxf_file, tmp_path):
    r = run(dxf_file, "image/vnd.dxf", tmp_path)
    assert r["dxf"]["extents"] == {"width": 8000.0, "height": 5000.0}
    assert r["dxf"]["entityCounts"] == {"LWPOLYLINE": 1, "INSERT": 1}
    assert r["dxf"]["units"] == "mm"
    assert r["sharpness"] is None and r["warnings"] == []
    with Image.open(tmp_path / "preview.webp") as p:
        assert p.width / p.height == pytest.approx(8 / 5, abs=0.05)


def test_dxf_without_units_warns(tmp_path):
    import ezdxf

    doc = ezdxf.new(units=0)
    doc.modelspace().add_line((0, 0), (10, 5))
    doc.saveas(tmp_path / "x.dxf")
    r = run(tmp_path / "x.dxf", "image/vnd.dxf", tmp_path)
    assert r["dxf"]["units"] is None and codes(r) == {"UNITLESS"}
