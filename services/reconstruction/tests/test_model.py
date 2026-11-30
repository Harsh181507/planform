from pathlib import Path
import io
import json
import math
import struct

import numpy as np
import pytest
import trimesh

from planform_recon.contract import TaskError
from planform_recon.model import build, glb
from planform_recon.model.mesh import Node
from planform_recon.tasks import model as task


def m(v, source="calibrated"):
    return {"value": v, "source": source, "confidence": 1}


def wall(i, a, b, t=0.2, h=2.6):
    return {"id": f"wall_{i:016d}", "start": a, "end": b, "thickness": m(t), "height": m(h), "baseElevation": m(0), "materials": {"left": "L", "right": "R"}}


def opening(i, w, kind, offset, width, height, sill=0.0):
    return {"id": f"open_{i:016d}", "wallId": f"wall_{w:016d}", "kind": kind, "offset": m(offset), "width": m(width), "height": m(height), "sillHeight": m(sill)}


def mat(i, color):
    return {"id": i, "name": i, "baseColor": color, "metalness": 0, "roughness": 1, "opacity": 1}


def scene(walls, openings=(), slabs=()):
    return {"metadata": {"scaleStatus": "metric"}, "walls": list(walls), "openings": list(openings), "slabs": list(slabs), "rooms": [],
            "materials": [mat("L", "#ff0000"), mat("R", "#00ff00"), mat("F", "#808080")]}


BOX = [wall(1, [0, 0], [6, 0]), wall(2, [6, 0], [6, 4]), wall(3, [6, 4], [0, 4]), wall(4, [0, 4], [0, 0])]
BOX_AREA = 6.2 * 4.2 - 5.8 * 3.8


def load(s):
    data, stats = glb.write(*build.build(s), {})
    return trimesh.load(io.BytesIO(data), file_type="glb"), data, stats


def node_mesh(n: Node) -> trimesh.Trimesh:
    pos = np.array([p for part in n.parts.values() for p in part.positions])
    return trimesh.Trimesh(pos, np.arange(len(pos)).reshape(-1, 3), process=True)


def wall_volume(s) -> float:
    return sum(node_mesh(n).volume for n in build.build(s)[0][0][1])


def test_box_has_the_exact_size_and_volume():
    _, _, stats = load(scene(BOX))
    assert stats["bounds"] == {"width": pytest.approx(6.2, abs=1e-3), "height": pytest.approx(2.6, abs=1e-3), "depth": pytest.approx(4.2, abs=1e-3)}
    assert wall_volume(scene(BOX)) == pytest.approx(BOX_AREA * 2.6, rel=1e-6)


def test_openings_remove_exactly_their_volume():
    holes = [opening(1, 1, "door", 1.5, 0.9, 2.1), opening(2, 1, "window", 4, 1.4, 1.2, 0.9), opening(3, 3, "void", 3, 1.2, 2.1)]
    removed = 0.2 * (0.9 * 2.1 + 1.4 * 1.2 + 1.2 * 2.1)
    assert wall_volume(scene(BOX, holes)) == pytest.approx(BOX_AREA * 2.6 - removed, rel=1e-6)


def test_opening_as_tall_as_the_wall():
    assert wall_volume(scene(BOX, [opening(1, 1, "void", 3, 1, 2.6)])) == pytest.approx(BOX_AREA * 2.6 - 0.2 * 2.6, rel=1e-6)


def test_every_wall_is_closed_and_faces_outwards():
    holes = [opening(1, 1, "door", 1.5, 0.9, 2.1), opening(2, 1, "window", 4, 1.4, 1.2, 0.9)]
    for n in build.build(scene([*BOX, wall(5, [3, 0], [3, 4], 0.1)], holes))[0][0][1]:
        mesh = node_mesh(n)
        assert mesh.volume > 0, n.id
        # Net normal area of a closed surface is zero, even with extra vertices along its edges.
        net = (mesh.face_normals * mesh.area_faces[:, None]).sum(axis=0)
        assert np.abs(net).max() < 1e-6, n.id


def test_walls_do_not_overlap_where_they_meet():
    walls = [*BOX, wall(5, [3, 0], [3, 4], 0.1), wall(6, [0, 2], [6, 2], 0.1)]
    plan = 6.2 * 4.2 - 5.8 * 3.8 + 3.8 * 0.1 + 5.8 * 0.1 - 0.01
    assert wall_volume(scene(walls)) == pytest.approx(plan * 2.6, rel=1e-6)


def test_slanted_corner_is_filled():
    walls = [wall(1, [0, 0], [4, 0]), wall(2, [4, 0], [6, 2])]
    shapes = build.footprints(walls)
    from shapely.geometry import Point
    from shapely.ops import unary_union
    joined = unary_union(list(shapes.values()))
    assert joined.geom_type == "Polygon"
    assert joined.contains(Point(4, 0))


def test_sides_use_their_own_material():
    node = build.build(scene([wall(1, [0, 0], [4, 0])]))[0][0][1][0]
    left = {tuple(n) for n in node.parts["L"].normals if abs(n[1]) < 0.5}
    right = {tuple(n) for n in node.parts["R"].normals}
    # Travelling along +X with Z towards the viewer, left is -Z.
    assert (0.0, 0.0, -1.0) in {tuple(round(v, 6) + 0.0 for v in n) for n in left}
    assert {tuple(round(v, 6) + 0.0 for v in n) for n in right} == {(0.0, 0.0, 1.0)}


def test_plan_is_not_mirrored():
    """X runs right and Z runs down the drawing, so seen from above (Y up) the model matches it."""
    g, _, _ = load(scene([wall(1, [0, 0], [4, 0]), wall(2, [4, 0], [4, 9])]))
    assert g.bounds[1][0] == pytest.approx(4.1, abs=1e-3) and g.bounds[1][2] == pytest.approx(9, abs=1e-3)


def test_glb_is_well_formed_and_carries_ids():
    slab = {"id": "slab_0000000000000001", "roomId": None, "kind": "floor", "polygon": [[0, 0], [6, 0], [6, 4], [0, 4]], "elevation": m(0), "thickness": m(0.15), "materialId": "F"}
    g, data, stats = load(scene(BOX, [opening(1, 1, "door", 1.5, 0.9, 2.1), opening(2, 1, "window", 4, 1.4, 1.2, 0.9), opening(3, 2, "void", 2, 1, 2)], [slab]))
    magic, version, total = struct.unpack("<III", data[:12])
    assert (magic, version, total) == (0x46546C67, 2, len(data))
    js = json.loads(data[20:20 + struct.unpack("<I", data[12:16])[0]])
    names = {n["name"] for n in js["nodes"]}
    assert {"walls", "openings", "floors", "wall_0000000000000001", "open_0000000000000001", "slab_0000000000000001"} <= names
    assert "open_0000000000000003" not in names  # a passage has nothing in it
    assert all(a["count"] > 0 for a in js["accessors"])
    assert all("min" in js["accessors"][p["attributes"]["POSITION"]] for mesh in js["meshes"] for p in mesh["primitives"])
    assert stats["triangles"] == sum(len(x.faces) for x in g.geometry.values())
    assert stats["nodes"] == 4 + 2 + 1
    glass = next(x for x in js["materials"] if x["name"] == "Glass")
    assert glass["alphaMode"] == "BLEND"


def test_output_is_deterministic():
    assert load(scene(BOX))[1] == load(scene(BOX))[1]


def test_concave_floor_is_triangulated_exactly():
    poly = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]]
    slab = {"id": "s", "roomId": None, "kind": "floor", "polygon": poly, "elevation": m(0), "thickness": m(0.2), "materialId": "F"}
    node = build.build(scene(BOX, (), [slab]))[0][2][1][0]
    assert node_mesh(node).volume == pytest.approx((6 * 2 + 2 * 3) * 0.2, rel=1e-6)


def test_task_round_trip(tmp_path):
    (tmp_path / "s.json").write_text(json.dumps(scene(BOX)))
    stats = task.run(str(tmp_path / "s.json"), str(tmp_path), lambda *_: None)
    assert (tmp_path / "model.glb").stat().st_size > 1000 and stats["triangles"] > 0
    (tmp_path / "e.json").write_text(json.dumps(scene([])))
    with pytest.raises(TaskError):
        task.run(str(tmp_path / "e.json"), str(tmp_path), lambda *_: None)


def test_wall_length_is_kept_to_the_millimetre():
    g, _, _ = load(scene([wall(1, [0, 0], [3.4567, 0])]))
    assert math.isclose(g.extents[0], 3.4567, abs_tol=1e-4)


def furniture(item="dining-table", pos=(3, 0, 2), turn=0.0, materials=None, size=(1.8, 0.75, 0.9)):
    w, h, d = size
    return {"id": "obj_0000000000000001", "name": "Table", "catalogItemId": item, "transform": {"position": list(pos), "rotation": [0, turn, 0], "scale": [1, 1, 1]},
            "dimensions": {"width": m(w), "height": m(h), "depth": m(d)}, "materials": materials or {}}


def test_furniture_has_its_size_place_and_turn():
    def box(turn):
        s = scene(BOX)
        s["objects"] = [furniture(turn=turn)]
        return node_mesh(build.build(s)[0][4][1][0]).bounds
    lo, hi = box(0)
    assert np.allclose(hi - lo, (1.8, 0.75, 0.9), atol=1e-6) and np.allclose((lo + hi) / 2, (3, 0.375, 2), atol=1e-6)
    lo, hi = box(math.pi / 2)
    assert np.allclose(hi - lo, (0.9, 0.75, 1.8), atol=1e-6)


def test_furniture_turns_the_way_three_js_does():
    s = scene(BOX)
    # The headboard is at local -Z. A quarter turn about Y takes -Z to -X.
    s["objects"] = [furniture("bed-king", turn=math.pi / 2, size=(1.9, 1.0, 2.1))]
    mesh = node_mesh(build.build(s)[0][4][1][0])
    top = mesh.vertices[mesh.vertices[:, 1] > 0.99]
    assert top[:, 0].max() < 3 - 0.9


def test_every_catalog_item_builds_closed_parts_and_chosen_finishes_are_used():
    from planform_recon.model.objects import catalog
    for i in catalog().values():
        s = scene(BOX)
        z = i["size"]
        slot = next(iter(i["slots"]))
        s["objects"] = [furniture(i["id"], size=(z["width"], z["height"], z["depth"]), materials={slot: "L"})]
        node = build.build(s)[0][4][1][0]
        assert node_mesh(node).volume > 0 and "L" in node.parts, i["id"]
        assert glb.write(*build.build(s), {})[1]["nodes"] == 5


def test_catalog_file_matches_its_source():
    """The editor's catalog is the source. This file must be regenerated when it changes."""
    from planform_recon.model.objects import catalog
    assert len(catalog()) >= 18 and catalog()["sofa-3"]["size"]["width"] == 2.1


def _patterned(**over):
    return {"id": "mat_00000000000000000001", "name": "White marble", "baseColor": "#ebeae8", "metalness": 0, "roughness": 0.15, "opacity": 1, "emissive": None,
            "maps": {"baseColor": None, "normal": None, "roughness": None, "ao": None}, "tileSize": None,
            "pattern": {"kind": "marble", "accent": "#9d9c9b", "size": 1.6}, **over}


def _gltf(data):
    n = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20:20 + n])


def test_patterns_become_textures_on_surfaces_and_colour_on_furniture():
    from planform_recon.model.mesh import Node, Part
    m = _patterned()
    quad = dict(positions=[(0, 0, 0), (3.2, 0, 0), (0, 0, 3.2)], normals=[(0, 1, 0)] * 3, uvs=[(0, 0), (3.2, 0), (0, 3.2)])
    def node(i, layer):
        n = Node(id=f"n{i}", kind="x", layer=layer, name="x")
        n.parts[m["id"]] = Part(**quad)
        return n
    data, _ = glb.write([("a", [node(1, "structural"), node(2, "decorative")])], [m], {})
    g = _gltf(data)
    by = {x["name"]: g["materials"][x["primitives"][0]["material"]] for x in g["meshes"]}
    assert "baseColorTexture" in by["n1"]["pbrMetallicRoughness"] and "baseColorTexture" not in by["n2"]["pbrMetallicRoughness"]
    assert len(g["images"]) == 1 and g["images"][0]["mimeType"] == "image/jpeg"
    view = g["bufferViews"][g["images"][0]["bufferView"]]
    assert view["byteOffset"] % 4 == 0
    loaded = trimesh.load(io.BytesIO(data), file_type="glb")
    assert len(loaded.geometry) == 2
    # 3.2 m holds two repeats of 1.6 m.
    uv = loaded.geometry["n1"].visual.uv[:, 0]
    assert round(float(uv.max() - uv.min()), 3) == 2.0


@pytest.mark.parametrize("kind", ["planks", "marble", "tile", "brick", "concrete", "terrazzo", "fabric"])
def test_patterns_vary_and_repeat_without_a_seam(kind):
    from planform_recon.model import patterns
    c = (np.arange(128) + 0.5) / 128
    u, v = np.meshgrid(c, c)
    t = patterns.value(kind, u, v)
    assert t.min() >= 0 and t.max() <= 1.0001 and t.std() > 0.01
    # Across the edge nothing changes more than it does somewhere inside.
    for a in (t, t.T):
        seam = np.abs(a[:, 0] - a[:, -1]).mean()
        inside = np.abs(np.diff(a, axis=1)).mean(axis=0).max()
        assert seam <= max(inside * 1.5, 0.08), kind


def test_patterns_match_the_editor():
    from planform_recon.model import patterns
    ref = json.loads((Path(__file__).parent / "fixtures" / "patterns.json").read_text())
    for kind, rows in ref.items():
        for u, v, want in rows:
            got = float(patterns.value(kind, np.array([u]), np.array([v]))[0])
            assert abs(got - want) < 1e-6, (kind, u, v)
