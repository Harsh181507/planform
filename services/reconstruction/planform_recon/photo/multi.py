"""Several overlapping photographs: camera positions from COLMAP, surfaces from depth maps fitted to its points."""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from ..contract import TaskError
from ..inference import registry
from . import layout as lay
from . import mesh, room, single
from .camera import NOMINAL_CAMERA_HEIGHT
from .cloud import normals_from_grid, resize_to, smooth_depth, surface_weight

Report = Callable[[str, float, str], None]
MIN_IMAGES = 5
MIN_REGISTERED = 0.6
MAX_REPROJECTION = 2.0
MIN_PARALLAX = 0.003  # of the longer side, left over after the best pure rotation
MIN_SPREAD = 0.12  # of the distance to what is photographed
MAX_SIDE = 1600
WORK = 256
MAX_SEEN = 8  # the detector is the slowest part on a CPU
CAP = 0.9
LOW_OVERLAP = "Take more photos that overlap by at least two thirds, moving sideways between them and not just turning on the spot."


@dataclass
class View:
    name: str
    R: np.ndarray  # world to camera
    t: np.ndarray
    camera: object
    uv: np.ndarray  # observed points in pixels
    xyz: np.ndarray

    @property
    def center(self) -> np.ndarray:
        return -self.R.T @ self.t

    def project(self, X: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        c = X @ self.R.T + self.t
        z = c[:, 2]
        uv = np.full((len(X), 2), -1.0)
        ok = z > 1e-6
        if ok.any():
            uv[ok] = np.asarray(self.camera.img_from_cam(c[ok]))
        return uv, z


def solve(folder: Path, names: list[str], work: Path) -> tuple[list[View], dict]:
    """Camera poses and sparse points. Refuses when too few photos fit together: fusing unrelated views would be fiction."""
    import pycolmap

    pycolmap.set_random_seed(0)
    db, out = work / "db.db", work / "sparse"
    out.mkdir(exist_ok=True)
    # One lens for one phone. Given a lens per photo, COLMAP can explain turning on the spot as walking.
    sizes = set()
    for n in names:
        with Image.open(folder / n) as im:
            sizes.add(im.size)

    mode = pycolmap.CameraMode.SINGLE if len(sizes) == 1 else pycolmap.CameraMode.AUTO
    pycolmap.extract_features(db, folder, camera_mode=mode, device=pycolmap.Device.cpu)
    pycolmap.match_exhaustive(db, device=pycolmap.Device.cpu)
    models = pycolmap.incremental_mapping(db, folder, out)
    if not models:
        raise TaskError("LOW_OVERLAP", f"The photos could not be joined together. {LOW_OVERLAP}")
    rec = max(models.values(), key=lambda m: m.num_reg_images())
    registered = rec.num_reg_images()
    err = float(rec.compute_mean_reprojection_error())
    stats = {"images": len(names), "registered": int(registered), "reprojectionErrorPx": round(err, 2), "points": int(rec.num_points3D())}
    if registered < max(4, MIN_REGISTERED * len(names)):
        raise TaskError("LOW_OVERLAP", f"Only {registered} of {len(names)} photos could be joined together. {LOW_OVERLAP}")
    if err > MAX_REPROJECTION:
        raise TaskError("UNSTABLE", f"The photos do not agree with each other well enough. Retake them with the same zoom, without blur. {LOW_OVERLAP}")
    views = []
    for im in rec.images.values():
        if not im.has_pose:
            continue
        pose = im.cam_from_world()
        obs = [(p.xy, rec.points3D[p.point3D_id].xyz) for p in im.points2D if p.has_point3D()]
        if len(obs) < 20:
            continue
        views.append(View(im.name, np.asarray(pose.rotation.matrix()), np.asarray(pose.translation), rec.cameras[im.camera_id], np.array([o[0] for o in obs]), np.array([o[1] for o in obs])))
    if len(views) < 4:
        raise TaskError("LOW_OVERLAP", f"Too few photos share enough detail. {LOW_OVERLAP}")
    # Photos taken from one spot can be joined into a panorama, but say nothing about distance.
    C = np.array([v.center for v in views])
    spread = float(np.max(np.linalg.norm(C - C.mean(axis=0), axis=1)))
    away = float(np.median([np.median(np.linalg.norm(v.xyz - v.center, axis=1)) for v in views]))
    if spread < MIN_SPREAD * away or rotation_residual(views, max(max(s) for s in sizes)) < MIN_PARALLAX:
        raise TaskError("NO_MOVEMENT", "The photos were all taken from nearly the same spot. Walk around the room and take them from different places.")
    return sorted(views, key=lambda v: v.name), stats


def rotation_residual(views: list[View], side: float) -> float:
    """How far points move between neighbouring photos beyond what turning the camera explains, as a share of the image.

    Uses only the images. COLMAP's own poses cannot be asked: it can invent movement, or bend the lens, to explain a panorama.
    """
    pairs = []
    # Each photo with the furthest one that still shares enough with it, where movement shows most.
    for n, a in enumerate(views):
        at = {tuple(np.round(p, 7)): i for i, p in enumerate(a.xyz)}
        for b in reversed(views[n + 1:]):
            m = [(at[k], j) for j, k in enumerate(tuple(np.round(p, 7)) for p in b.xyz) if k in at]
            if len(m) < 40:
                continue
            i, j = np.array(m).T
            c = np.array([a.camera.width / 2, a.camera.height / 2])
            pairs.append((a.uv[i] - c, b.uv[j] - c))
            break
    if not pairs:
        return 1.0
    best = np.inf
    for f in side * np.geomspace(0.45, 2.5, 18):
        left = []
        for p, q in pairs:
            x = np.column_stack([p / f, np.ones(len(p))])
            y = np.column_stack([q / f, np.ones(len(q))])
            x /= np.linalg.norm(x, axis=1, keepdims=True)
            y /= np.linalg.norm(y, axis=1, keepdims=True)
            u, _s, vt = np.linalg.svd(x.T @ y)
            R = vt.T @ np.diag([1, 1, np.linalg.det(vt.T @ u.T)]) @ u.T
            r = np.linalg.norm(x @ R.T - y, axis=1)
            # Most points may lie on one far wall, which hardly shows movement. The rest do.
            left.append(np.percentile(r, 85) * f / side)
        best = min(best, float(np.median(left)))
    return best


def align(x: np.ndarray, y: np.ndarray) -> tuple[float, float, float]:
    """Robust y = a x + b. Returns (a, b, median relative error)."""
    A = np.column_stack([x, np.ones_like(x)])
    w = np.ones_like(x)
    a = b = 0.0
    for _ in range(25):
        sw = np.sqrt(w)[:, None]
        (a, b), *_ = np.linalg.lstsq(A * sw, y * sw[:, 0], rcond=None)
        r = np.abs(a * x + b - y) / np.maximum(np.abs(y), 1e-6)
        s = max(float(np.median(r)) * 1.5, 1e-4)
        w = 1.0 / (1.0 + (r / s) ** 2) / np.maximum(y ** 2, 1e-9)
    return float(a), float(b), float(np.median(np.abs(a * x + b - y) / np.maximum(np.abs(y), 1e-6)))


def depth_in_world(raw: np.ndarray, v: View, metric: bool) -> tuple[np.ndarray | None, float, float]:
    """Fits one network depth map to the sparse points. Returns depth, the fit's error, and world units per metre when metric."""
    h, w = raw.shape
    z = (v.xyz @ v.R.T + v.t)[:, 2]
    u, s = v.uv[:, 0], v.uv[:, 1]
    ok = (z > 0) & (u >= 0) & (s >= 0) & (u < w - 1) & (s < h - 1)
    if ok.sum() < 20:
        return None, 1.0, 0.0
    net = cv2.remap(raw, u[ok].astype(np.float32)[None], s[ok].astype(np.float32)[None], cv2.INTER_LINEAR)[0].astype(np.float64)
    if metric:
        a, b, e = align(net, z[ok])
        d = a * raw + b
        ratio = float(np.median(z[ok] / np.maximum(net, 1e-6)))
    else:
        a, b, e = align(net, 1.0 / z[ok])
        d = 1.0 / np.maximum(a * raw + b, 1e-4 * abs(a) + 1e-6)
        ratio = 0.0
    if a <= 0 or e > 0.15:
        return None, e, ratio
    far = np.percentile(z[ok], 98) * 2.0
    d = np.where((d > 0) & (d < far), d, 0).astype(np.float32)
    return d, e, ratio


def run(files: list[tuple[str, np.ndarray]], work: Path, report: Report) -> tuple[dict, np.ndarray, bytes]:
    folder = work / "images"
    folder.mkdir()
    images: dict[str, np.ndarray] = {}
    for name, rgb in files:
        rgb, _ = resize_to(rgb, MAX_SIDE)
        images[name] = rgb
        Image.fromarray(rgb).save(folder / name, quality=95)
    report("ANALYZING", 10, "Finding where each photo was taken")
    views, stats = solve(folder, list(images), work)

    report("SEGMENTING", 35, "Looking for doors, windows and furniture")
    step = max(1, int(np.ceil(len(views) / MAX_SEEN)))
    seen = {v.name: single.see(images[v.name]) for v in views[::step]}
    registry.release("detector")
    registry.release("segmenter")

    report("RECONSTRUCTING", 60, "Estimating depth")
    engine = registry.get("depth")
    maps: dict[str, np.ndarray] = {}
    ratios = []
    for v in views:
        d, _e, ratio = depth_in_world(engine.estimate(images[v.name]), v, engine.metric)
        if d is not None:
            maps[v.name] = d
            if ratio:
                ratios.append(ratio)
    metric = engine.metric and bool(ratios)
    registry.release("depth")
    if len(maps) < 3:
        raise TaskError("LOW_OVERLAP", f"Depth could not be fitted to enough photos. {LOW_OVERLAP}")
    views = [v for v in views if v.name in maps]

    report("RECONSTRUCTING", 75, "Joining surfaces")
    parts = {v.name: _lift(v, maps[v.name], images[v.name], seen.get(v.name, [])) for v in views}
    small = {v.name: resize_to(maps[v.name], WORK) for v in views}
    for v in views:
        parts[v.name]["agree"] = _agreement(v, parts[v.name], views, small)
    pts = np.concatenate([p["P"][p["agree"]] for p in parts.values()])
    nor = np.concatenate([p["N"][p["agree"]] for p in parts.values()])
    col = np.concatenate([p["C"][p["agree"]] for p in parts.values()])
    wgt = np.concatenate([p["W"][p["agree"]] for p in parts.values()])
    wall = np.concatenate([~p["hide"][p["agree"]] for p in parts.values()])
    if len(pts) < 2000:
        raise TaskError("LOW_OVERLAP", f"Too little of the room is seen from more than one place. {LOW_OVERLAP}")
    centers = np.array([v.center for v in views])
    # Phones are held roughly upright, so the average up of the cameras is a fair start.
    up = np.mean([-v.R[1] for v in views], axis=0)

    report("GENERATING_GEOMETRY", 85, "Fitting the room")
    unit = float(np.median(ratios)) if metric else None
    k = 1.0 / unit if unit else 2.5 / float(np.median([np.median(m[m > 0]) for m in maps.values()]))
    l = lay.fit(pts[wall] * k, nor[wall], wgt[wall], up, centers * k)
    if l is not None and not metric and l.floor_seen:
        h = float(np.median(l.to_room(centers * k)[:, 1])) - l.floor
        k *= NOMINAL_CAMERA_HEIGHT / max(h, 0.05)
        l = lay.fit(pts[wall] * k, nor[wall], wgt[wall], up, centers * k)
    if l is None or l.planarity < lay.MIN_PLANARITY:
        raise TaskError("NO_ROOM", "The photos fit together, but no room could be made out. Include the floor and the corners of the room.")

    found: list[room.Found] = []
    for v in views:
        for it in seen.get(v.name, []):
            f = _place(v, it, parts[v.name], l, k)
            if f:
                found.append(f)
    once = room.settle(room.merge(found), views_needed=2)
    rp = l.to_room(pts * k)
    colors = room.surface_colors(l, rp[wall], col[wall])
    stats["points"] = int(len(pts))
    stats["planarity"] = round(l.planarity, 3)
    draft = room.build_draft(l, once, colors, CAP, "photo-multi", stats, "metric-model" if metric else "camera-height")
    w = draft["warnings"]
    w.append({"code": "SCALE", "message": "Photos carry no scale. Mark a distance you have measured to make sizes real."})
    if stats["registered"] < stats["images"]:
        w.append({"code": "LEFT_OUT", "message": f"{stats['images'] - stats['registered']} of {stats['images']} photos did not fit with the others and were left out."})
    unseen = [n for n, s in l.sides.items() if not s.observed]
    if unseen:
        w.append({"code": "UNSEEN_WALLS", "message": f"{len(unseen)} of 4 walls were not seen clearly and were assumed. They are marked for checking."})
    if l.ceiling is None:
        w.append({"code": "NO_CEILING", "message": "The ceiling was not seen clearly. The assumed wall height is used."})
    if l.planarity < 0.45:
        w.append({"code": "UNSURE", "message": "The surfaces fit a simple rectangular room poorly. It may have another shape, so check the walls."})
    report("EXPORTING", 93, "Saving the room")
    back = room.topdown(l, rp, col, draft["imageWidth"], draft["imageHeight"])
    return draft, back, _surface(pts * k, nor, col, l)


def _lift(v: View, depth: np.ndarray, rgb: np.ndarray, items: list[dict]) -> dict:
    d, s = resize_to(smooth_depth(depth), WORK)
    h, w = d.shape
    X, Y = np.meshgrid((np.arange(w) + 0.5) / s, (np.arange(h) + 0.5) / s)
    n = np.asarray(v.camera.cam_from_img(np.column_stack([X.ravel(), Y.ravel()])))
    Pc = np.dstack([n[:, 0].reshape(h, w), n[:, 1].reshape(h, w), np.ones((h, w))]) * d[..., None]
    N, ok = normals_from_grid(Pc)
    hide = np.zeros((h, w), bool)
    for it in items:
        if it["label"] != "rug":
            hide |= cv2.dilate(cv2.resize(it["mask"].astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST), np.ones((3, 3), np.uint8)) > 0
    W = surface_weight(Pc, N)
    small = cv2.resize(rgb, (w, h), interpolation=cv2.INTER_AREA)
    i = np.flatnonzero(ok & (d > 0))
    return {
        "P": (Pc.reshape(-1, 3)[i] - v.t) @ v.R, "N": N.reshape(-1, 3)[i] @ v.R, "C": small.reshape(-1, 3)[i], "W": W.reshape(-1)[i], "hide": hide.reshape(-1)[i],
        "index": i, "shape": (h, w), "scale": s,
    }


def _agreement(v: View, part: dict, views: list[View], small: dict) -> np.ndarray:
    """Keeps points that another view also sees at about that depth."""
    votes = np.zeros(len(part["P"]), int)
    against = np.zeros(len(part["P"]), int)
    near = sorted((o for o in views if o is not v), key=lambda o: float(np.linalg.norm(o.center - v.center)))[:6]
    for o in near:
        d, s = small[o.name]
        uv, z = o.project(part["P"])
        u, w = (uv[:, 0] * s).astype(int), (uv[:, 1] * s).astype(int)
        ok = (z > 0) & (u >= 0) & (w >= 0) & (u < d.shape[1]) & (w < d.shape[0])
        there = np.zeros(len(z))
        there[ok] = d[w[ok], u[ok]]
        ok &= there > 0
        rel = np.where(ok, np.abs(there - z) / np.maximum(z, 1e-9), 9)
        votes += rel < 0.06
        against += ok & (there > z * 1.12)  # the other view sees past this point
    return (votes >= 1) & (votes >= against)


def _place(v: View, it: dict, part: dict, l: lay.Layout, k: float) -> room.Found | None:
    h, w = part["shape"]
    m = cv2.resize(it["mask"].astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST) > 0
    if it["label"] in ("door", "window"):
        ys, xs = np.nonzero(m)
        if len(xs) < 10:
            return None
        pick = np.linspace(0, len(xs) - 1, min(300, len(xs))).astype(int)
        n = np.asarray(v.camera.cam_from_img(np.column_stack([(xs[pick] + 0.5) / part["scale"], (ys[pick] + 0.5) / part["scale"]])))
        dirs = np.column_stack([n, np.ones(len(n))]) @ v.R
        return room.opening_on_wall(l, v.center * k, dirs, it["label"], it["score"])
    core = (cv2.erode(m.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0).reshape(-1)[part["index"]]
    return room.object_box(l, part["P"][core & part["agree"]] * k, it["label"], it["score"])


def _surface(pts: np.ndarray, nor: np.ndarray, col: np.ndarray, l: lay.Layout) -> bytes:
    import open3d as o3d

    pc = o3d.geometry.PointCloud(o3d.utility.Vector3dVector(pts))
    pc.normals = o3d.utility.Vector3dVector(nor)
    pc.colors = o3d.utility.Vector3dVector(col / 255.0)
    pc = pc.voxel_down_sample(0.02)
    pc, _ = pc.remove_statistical_outlier(16, 2.0)
    try:
        m, dens = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(pc, depth=8, n_threads=2)
        dens = np.asarray(dens)
        m.remove_vertices_by_mask(dens < np.quantile(dens, 0.08))
        if len(m.triangles) > 150_000:
            m = m.simplify_quadric_decimation(150_000)
        if len(m.triangles) > 500:
            return mesh.colored(np.asarray(m.vertices), np.clip(np.asarray(m.vertex_colors) * 255, 0, 255), np.asarray(m.triangles), l)
    except RuntimeError:
        pass
    return mesh.colored(np.asarray(pc.points), np.asarray(pc.colors) * 255, None, l)
