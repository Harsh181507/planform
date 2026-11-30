"""Turn one scene document into a GLB file."""

import json
from collections.abc import Callable
from pathlib import Path

from ..contract import TaskError
from ..model import build, glb

Report = Callable[[str, float, str], None]


def run(path: str, out_dir: str, report: Report) -> dict:
    report("RECONSTRUCTING", 15, "Reading the scene")
    scene = json.loads(Path(path).read_text("utf-8"))
    report("GENERATING_GEOMETRY", 35, "Building walls, openings and floors")
    groups, materials = build.build(scene)
    report("EXPORTING", 80, "Writing the 3D file")
    try:
        data, stats = glb.write(groups, materials, {"scaleStatus": scene["metadata"]["scaleStatus"], "units": "meter"})
    except ValueError as e:
        raise TaskError("EMPTY_SCENE", "The plan has nothing to build.") from e
    (Path(out_dir) / "model.glb").write_bytes(data)
    return stats
