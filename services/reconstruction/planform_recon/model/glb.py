"""Minimal binary glTF 2.0 writer."""

import json
import struct

import numpy as np

from . import patterns
from .mesh import Node

FLOAT, UINT = 5126, 5125
ARRAY, ELEMENT = 34962, 34963


def _linear(hex_color: str) -> list[float]:
    """glTF colours are linear, scene colours are sRGB."""
    c = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]


def write(groups: list[tuple[str, list[Node]]], materials: list[dict], meta: dict) -> tuple[bytes, dict]:
    # Walls, floors and ceilings have texture coordinates in metres, so they carry patterns. Furniture does not, and keeps the plain colour.
    used = {(m, n.layer == "structural") for _, nodes in groups for n in nodes for m in n.parts}
    pattern = {m["id"]: m["pattern"] for m in materials if m.get("pattern")}
    looks = [(m, textured) for m in materials for textured in (False, True)
             if ((m["id"], textured) in used if m["id"] in pattern else not textured and ((m["id"], True) in used or (m["id"], False) in used))]
    mats = [m for m, _ in looks]
    index = {(m["id"], textured): i for i, (m, textured) in enumerate(looks)}
    g: dict = {
        "asset": {"version": "2.0", "generator": "planform", "extras": meta}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [],
        "accessors": [], "bufferViews": [], "buffers": [],
        "materials": [{
            "name": m["name"], "extras": {"id": m["id"]},
            "pbrMetallicRoughness": {
                "baseColorFactor": [*(round(v, 6) for v in _linear(m["baseColor"])), m["opacity"]],
                "metallicFactor": m["metalness"], "roughnessFactor": m["roughness"],
            },
            **({"alphaMode": "BLEND", "doubleSided": True} if m["opacity"] < 1 else {}),
        } for m in mats],
    }
    blob = bytearray()

    def accessor(data: np.ndarray, kind: str, component: int, target: int, bounds: bool = False) -> int:
        while len(blob) % 4:
            blob.append(0)
        g["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": data.nbytes, "target": target})
        blob.extend(data.tobytes())
        a = {"bufferView": len(g["bufferViews"]) - 1, "componentType": component, "count": len(data), "type": kind}
        if bounds:
            a["min"], a["max"] = [float(v) for v in data.min(axis=0)], [float(v) for v in data.max(axis=0)]
        g["accessors"].append(a)
        return len(g["accessors"]) - 1

    triangles, count = 0, 0
    lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
    for group, nodes in groups:
        children = []
        for n in nodes:
            prims = []
            for mat, part in n.parts.items():
                if not part.positions:
                    continue
                uv = np.array(part.uvs, "<f4")
                if mat in pattern:
                    # Texture coordinates are metres. One repeat covers the pattern's size.
                    uv = uv / np.float32(pattern[mat]["size"])
                v = np.hstack([np.array(part.positions, "<f4"), np.array(part.normals, "<f4"), uv])
                # Identical corners are shared; faces meeting at an edge keep their own normals.
                uniq, inverse = np.unique(np.round(v, 6), axis=0, return_inverse=True)
                pos = uniq[:, :3].astype("<f4")
                lo, hi = np.minimum(lo, pos.min(axis=0)), np.maximum(hi, pos.max(axis=0))
                triangles += part.triangles
                prims.append({
                    "attributes": {
                        "POSITION": accessor(pos, "VEC3", FLOAT, ARRAY, True), "NORMAL": accessor(uniq[:, 3:6].astype("<f4"), "VEC3", FLOAT, ARRAY),
                        "TEXCOORD_0": accessor(uniq[:, 6:8].astype("<f4"), "VEC2", FLOAT, ARRAY),
                    },
                    "indices": accessor(inverse.reshape(-1).astype("<u4"), "SCALAR", UINT, ELEMENT),
                    "material": index[mat, mat in pattern and n.layer == "structural"],
                })
            if not prims:
                continue
            g["meshes"].append({"name": n.id, "primitives": prims})
            g["nodes"].append({"name": n.id, "mesh": len(g["meshes"]) - 1, "extras": {"id": n.id, "kind": n.kind, "layer": n.layer, "label": n.name}})
            children.append(len(g["nodes"]) - 1)
            count += 1
        if children:
            g["nodes"].append({"name": group, "children": children, "extras": {"group": group}})
            g["scenes"][0]["nodes"].append(len(g["nodes"]) - 1)
    if not triangles:
        raise ValueError("scene has no geometry")
    for i, (m, textured) in enumerate(looks):
        if not textured:
            continue
        data = patterns.jpeg(pattern[m["id"]]["kind"], m["baseColor"], pattern[m["id"]]["accent"])
        while len(blob) % 4:
            blob.append(0)
        g["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data)})
        blob.extend(data)
        g.setdefault("images", []).append({"bufferView": len(g["bufferViews"]) - 1, "mimeType": "image/jpeg"})
        g.setdefault("textures", []).append({"source": len(g["images"]) - 1, "sampler": 0})
        g["samplers"] = [{"wrapS": 10497, "wrapT": 10497, "magFilter": 9729, "minFilter": 9987}]
        pbr = g["materials"][i]["pbrMetallicRoughness"]
        pbr["baseColorTexture"] = {"index": len(g["textures"]) - 1}
        pbr["baseColorFactor"] = [1, 1, 1, m["opacity"]]
    while len(blob) % 4:
        blob.append(0)
    g["buffers"].append({"byteLength": len(blob)})
    js = json.dumps(g, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob))
    out += struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob)
    size = hi - lo
    return out, {
        "triangles": triangles, "nodes": count,
        "bounds": {"width": round(float(size[0]), 4), "height": round(float(size[1]), 4), "depth": round(float(size[2]), 4)},
    }
