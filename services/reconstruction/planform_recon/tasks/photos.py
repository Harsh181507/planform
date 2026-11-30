"""Room photographs to an editable draft."""

import tempfile
from collections.abc import Callable
from pathlib import Path

from PIL import Image

from ..contract import TaskError
from ..imaging import decode as dec

Report = Callable[[str, float, str], None]


def run(paths: list[str], mimes: list[str], out_dir: str, report: Report) -> dict:
    from ..inference import engines, registry
    from ..photo import camera, multi, single

    engines.install()
    if not registry.available("depth"):
        raise TaskError("ENGINE_UNAVAILABLE", "This server has no depth model installed. Ask the administrator to fetch the models.")
    report("ANALYZING", 5, "Reading the photos")
    if len(paths) == 1:
        d = dec.decode(paths[0], mimes[0])
        assert d.rgb is not None
        cam = camera.from_image(d.rgb.shape[1], d.rgb.shape[0], camera.focal_from_exif(paths[0]))
        draft, back, glb = single.run(d.rgb, cam, report)
    else:
        if len(paths) < multi.MIN_IMAGES:
            raise TaskError("TOO_FEW", f"Use one photo, or at least {multi.MIN_IMAGES} overlapping ones.")
        files = []
        for i, (p, m) in enumerate(zip(paths, mimes)):
            d = dec.decode(p, m)
            assert d.rgb is not None
            files.append((f"{i:03d}.jpg", d.rgb))
        with tempfile.TemporaryDirectory(prefix="colmap-") as tmp:
            draft, back, glb = multi.run(files, Path(tmp), report)
    Image.fromarray(back).save(Path(out_dir) / "plan.webp", "WEBP", quality=88)
    (Path(out_dir) / "photo.glb").write_bytes(glb)
    return draft
