"""The photographed surfaces as GLB, in the draft's frame: one unit per nominal metre, origin at the draft's top left."""

import io
import json
import struct

import numpy as np
from PIL import Image

from .layout import Layout
from .room import MARGIN

MAX_TEXTURE = 1280


def frame(layout: Layout, pts: np.ndarray) -> np.ndarray:
    p = layout.to_room(pts)
    return p - np.array([layout.sides["left"].offset - MARGIN, layout.floor, layout.sides["back"].offset - MARGIN])


def _pack(g: dict, blob: bytes) -> bytes:
    blob += b"\0" * (-len(blob) % 4)
    g["buffers"] = [{"byteLength": len(blob)}]
    js = json.dumps(g, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    return struct.pack("<III", 0x46546C67, 2, 20 + len(js) + 8 + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + blob


class _Writer:
    def __init__(self):
        self.blob = bytearray()
        self.views: list[dict] = []
        self.accessors: list[dict] = []

    def view(self, data: bytes, target: int | None = None) -> int:
        self.blob += b"\0" * (-len(self.blob) % 4)
        v = {"buffer": 0, "byteOffset": len(self.blob), "byteLength": len(data)}
        if target:
            v["target"] = target
        self.views.append(v)
        self.blob += data
        return len(self.views) - 1

    def array(self, a: np.ndarray, kind: str, comp: int, target: int = 34962, bounds: bool = False, norm: bool = False) -> int:
        acc = {"bufferView": self.view(a.tobytes(), target), "componentType": comp, "count": len(a), "type": kind}
        if bounds:
            acc["min"], acc["max"] = [float(v) for v in a.min(axis=0)], [float(v) for v in a.max(axis=0)]
        if norm:
            acc["normalized"] = True
        self.accessors.append(acc)
        return len(self.accessors) - 1

    def finish(self, prim: dict, material: dict, extra: dict | None = None) -> bytes:
        g = {
            "asset": {"version": "2.0", "generator": "planform"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "name": "photo"}],
            "meshes": [{"primitives": [prim]}], "materials": [material], "accessors": self.accessors, "bufferViews": self.views,
            "extensionsUsed": ["KHR_materials_unlit"], **(extra or {}),
        }
        return _pack(g, bytes(self.blob))


def textured(P: np.ndarray, ok: np.ndarray, rgb: np.ndarray, layout: Layout) -> bytes:
    """One photo draped over its own depth. Torn where depth jumps, so nothing is stretched between surfaces."""
    h, w = P.shape[:2]
    idx = np.arange(h * w).reshape(h, w)
    Z = P[..., 2]
    quads = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], axis=-1).reshape(-1, 4)
    zq = Z.reshape(-1)[quads]
    keep = (zq.max(axis=1) / np.maximum(zq.min(axis=1), 1e-6) < 1.08) & ok.reshape(-1)[quads].any(axis=1)
    q = quads[keep]
    tri = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    used, inv = np.unique(tri, return_inverse=True)
    pos = frame(layout, P.reshape(-1, 3)[used]).astype("<f4")
    v, u = np.divmod(used, w)
    uv = np.column_stack([(u + 0.5) / w, (v + 0.5) / h]).astype("<f4")
    img = Image.fromarray(rgb)
    img.thumbnail((MAX_TEXTURE, MAX_TEXTURE))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    g = _Writer()
    prim = {
        "attributes": {"POSITION": g.array(pos, "VEC3", 5126, bounds=True), "TEXCOORD_0": g.array(uv, "VEC2", 5126)},
        "indices": g.array(inv.reshape(-1).astype("<u4"), "SCALAR", 5125, 34963), "material": 0,
    }
    view = g.view(buf.getvalue())
    mat = {"name": "Photo", "doubleSided": True, "extensions": {"KHR_materials_unlit": {}}, "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0}}
    return g.finish(prim, mat, {"textures": [{"source": 0}], "images": [{"bufferView": view, "mimeType": "image/jpeg"}]})


def colored(points: np.ndarray, colors: np.ndarray, triangles: np.ndarray | None, layout: Layout) -> bytes:
    """A fused surface, or points when there is none, coloured per vertex."""
    g = _Writer()
    pos = frame(layout, points).astype("<f4")
    lin = ((colors.astype(np.float32) / 255) ** 2.2 * 255).round().astype(np.uint8)
    rgba = np.column_stack([lin, np.full(len(lin), 255, np.uint8)])
    prim = {"attributes": {"POSITION": g.array(pos, "VEC3", 5126, bounds=True), "COLOR_0": g.array(rgba, "VEC4", 5121, norm=True)}, "material": 0}
    if triangles is not None:
        prim["indices"] = g.array(triangles.reshape(-1).astype("<u4"), "SCALAR", 5125, 34963)
    else:
        prim["mode"] = 0
    return g.finish(prim, {"name": "Photos", "doubleSided": True, "extensions": {"KHR_materials_unlit": {}}, "pbrMetallicRoughness": {"metallicFactor": 0}})
