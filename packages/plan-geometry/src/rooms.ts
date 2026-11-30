import type { PlanPoint, PlanWall, RoomLabel } from '@planform/contracts';
import { selfIntersects, signedArea } from '@planform/scene-schema';
import { dist, insidePolygon, project, wallLength } from './basics';

export interface PlanRoom {
  /** Along wall centrelines. */
  boundary: PlanPoint[];
  wallIds: string[];
  /** Between wall faces, which is the area people mean. Pixels squared. */
  netArea: number;
  center: PlanPoint;
  label: RoomLabel | null;
}

interface Edge { a: number; b: number; wall: PlanWall }

/** How far an end may be from another wall and still count as joined. */
export const joinTolerance = (a: PlanWall, b: PlanWall) => Math.max(2, Math.max(a.thickness, b.thickness) * 0.6);

/** Enclosed areas, found as the faces of the planar graph that wall centrelines form. */
export function findRooms(walls: readonly PlanWall[], labels: readonly RoomLabel[] = []): PlanRoom[] {
  const { nodes, edges } = buildGraph(walls);
  const rooms: PlanRoom[] = [];
  for (const face of faces(nodes, prune(edges))) {
    const { boundary, thickness } = simplify(face.map((e) => nodes[e.from]!), face.map((e) => e.wall.thickness));
    // Image Y points down, so the traversal in faces() gives interior faces a positive shoelace area.
    const area = signedArea(boundary);
    if (boundary.length < 3 || area <= 0 || selfIntersects(boundary)) continue;
    const inner = inset(boundary, thickness);
    const net = inner ? Math.abs(signedArea(inner)) : 0;
    const t = Math.max(...thickness);
    // Slivers between nearly parallel walls are not rooms.
    if (net < t * t) continue;
    rooms.push({ boundary, wallIds: [...new Set(face.map((e) => e.wall.id))], netArea: net, center: interiorPoint(boundary), label: null });
  }
  rooms.sort((p, q) => q.netArea - p.netArea);
  for (const l of labels) {
    const r = rooms.find((x) => !x.label && insidePolygon(l.point, x.boundary));
    if (r) r.label = l;
  }
  return rooms;
}

function buildGraph(walls: readonly PlanWall[]) {
  const real = walls.filter((w) => wallLength(w) > 1e-6);
  const cuts: PlanPoint[][] = real.map((w) => [w.start, w.end]);
  for (let i = 0; i < real.length; i++) {
    for (let j = i + 1; j < real.length; j++) {
      const p = real[i]!, q = real[j]!, tol = joinTolerance(p, q);
      const x = crossing(p, q, tol);
      if (x) {
        cuts[i]!.push(x);
        cuts[j]!.push(x);
        continue;
      }
      // Parallel walls can still touch end to end, or an end can rest on the other's side.
      for (const [e, w, k] of [[p.start, q, j], [p.end, q, j], [q.start, p, i], [q.end, p, i]] as const) {
        const hit = project(e, w.start, w.end);
        if (hit.away <= tol) cuts[k]!.push(hit.point);
      }
    }
  }
  const nodes: PlanPoint[] = [];
  const nodeFor = (p: PlanPoint, tol: number) => {
    let best = -1, bestD = tol;
    nodes.forEach((n, i) => {
      const d = dist(n, p);
      if (d <= bestD) { best = i; bestD = d; }
    });
    if (best >= 0) return best;
    nodes.push(p);
    return nodes.length - 1;
  };
  const edges = new Map<string, Edge>();
  // Crossings first: they sit exactly on centrelines, so ends gather around them and not the other way round.
  real.forEach((w, i) => cuts[i]!.slice(2).forEach((p) => nodeFor(p, Math.max(1, w.thickness * 0.3))));
  real.forEach((w, i) => {
    const tol = Math.max(2, w.thickness * 0.6);
    const along = [...new Set(cuts[i]!.map((p) => nodeFor(p, tol)))]
      .map((n) => ({ n, d: (nodes[n]![0] - w.start[0]) * (w.end[0] - w.start[0]) + (nodes[n]![1] - w.start[1]) * (w.end[1] - w.start[1]) }))
      .sort((p, q) => p.d - q.d);
    for (let k = 1; k < along.length; k++) {
      const a = along[k - 1]!.n, b = along[k]!.n;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!edges.has(key)) edges.set(key, { a, b, wall: w });
    }
  });
  return { nodes, edges: [...edges.values()] };
}

/** Intersection of two centrelines, each allowed to run a little past its end. */
function crossing(p: PlanWall, q: PlanWall, tol: number): PlanPoint | null {
  const rx = p.end[0] - p.start[0], ry = p.end[1] - p.start[1], sx = q.end[0] - q.start[0], sy = q.end[1] - q.start[1];
  const lp = Math.hypot(rx, ry), lq = Math.hypot(sx, sy), det = rx * sy - ry * sx;
  if (Math.abs(det) < 0.02 * lp * lq) return null;
  const qx = q.start[0] - p.start[0], qy = q.start[1] - p.start[1];
  const t = (qx * sy - qy * sx) / det, u = (qx * ry - qy * rx) / det;
  const et = tol / lp, eu = tol / lq;
  if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) return null;
  return [p.start[0] + rx * t, p.start[1] + ry * t];
}

/** Walls that end in the open enclose nothing. */
function prune(edges: Edge[]): Edge[] {
  let live = edges;
  for (;;) {
    const degree = new Map<number, number>();
    for (const e of live) {
      degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
      degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    }
    const next = live.filter((e) => degree.get(e.a)! > 1 && degree.get(e.b)! > 1);
    if (next.length === live.length) return live;
    live = next;
  }
}

function faces(nodes: PlanPoint[], edges: Edge[]) {
  interface Half { from: number; to: number; wall: PlanWall; angle: number; twin: Half; used: boolean }
  const out = new Map<number, Half[]>();
  for (const e of edges) {
    const angle = (f: number, t: number) => Math.atan2(nodes[t]![1] - nodes[f]![1], nodes[t]![0] - nodes[f]![0]);
    const h = { from: e.a, to: e.b, wall: e.wall, angle: angle(e.a, e.b), used: false } as Half;
    const k = { from: e.b, to: e.a, wall: e.wall, angle: angle(e.b, e.a), used: false, twin: h } as Half;
    h.twin = k;
    for (const x of [h, k]) out.set(x.from, [...(out.get(x.from) ?? []), x]);
  }
  for (const list of out.values()) list.sort((p, q) => p.angle - q.angle);
  const result: Half[][] = [];
  for (const list of out.values()) {
    for (const first of list) {
      if (first.used) continue;
      const face: Half[] = [];
      let h = first;
      while (!h.used) {
        h.used = true;
        face.push(h);
        // At the far node, take the edge just before the way back: the tightest turn.
        const around = out.get(h.to)!;
        h = around[(around.indexOf(h.twin) - 1 + around.length) % around.length]!;
      }
      result.push(face);
    }
  }
  return result;
}

/** Drops points on straight runs. The thicker wall wins where two share a run. */
function simplify(points: PlanPoint[], thickness: number[]) {
  let pts = points.map((p, i) => ({ p, t: thickness[i]! }));
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length]!, cur = pts[i]!, next = pts[(i + 1) % pts.length]!;
      const c = (cur.p[0] - prev.p[0]) * (next.p[1] - cur.p[1]) - (cur.p[1] - prev.p[1]) * (next.p[0] - cur.p[0]);
      const l = dist(prev.p, cur.p) * dist(cur.p, next.p);
      const forward = (cur.p[0] - prev.p[0]) * (next.p[0] - cur.p[0]) + (cur.p[1] - prev.p[1]) * (next.p[1] - cur.p[1]) > 0;
      if (Math.abs(c) < 0.005 * l && forward && Math.abs(prev.t - cur.t) < 0.25 * Math.max(prev.t, cur.t)) {
        prev.t = Math.max(prev.t, cur.t);
        pts = pts.filter((x) => x !== cur);
        changed = true;
        break;
      }
    }
  }
  return { boundary: pts.map((x) => x.p), thickness: pts.map((x) => x.t) };
}

/** Moves each edge inward by half its wall's thickness. Null when the walls leave nothing between them. */
export function inset(boundary: readonly PlanPoint[], thickness: readonly number[]): PlanPoint[] | null {
  const n = boundary.length;
  const lines = boundary.map((a, i) => {
    const b = boundary[(i + 1) % n]!, l = dist(a, b) || 1;
    const d: PlanPoint = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const h = thickness[i]! / 2;
    return { p: [a[0] - d[1] * h, a[1] + d[0] * h] as PlanPoint, d };
  });
  const out: PlanPoint[] = [];
  for (let i = 0; i < n; i++) {
    const a = lines[(i - 1 + n) % n]!, b = lines[i]!;
    const det = a.d[0] * b.d[1] - a.d[1] * b.d[0];
    if (Math.abs(det) < 1e-3) {
      // Straight run whose thickness changes: step across at the shared point.
      const v = boundary[i]!;
      for (const l of [a, b]) {
        const t = (v[0] - l.p[0]) * l.d[0] + (v[1] - l.p[1]) * l.d[1];
        out.push([l.p[0] + l.d[0] * t, l.p[1] + l.d[1] * t]);
      }
      continue;
    }
    const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / det;
    out.push([a.p[0] + a.d[0] * t, a.p[1] + a.d[1] * t]);
  }
  return signedArea(out) > 0 ? out : null;
}

/** A point well inside, for placing a name. The centroid of an L-shaped room can fall outside it. */
export function interiorPoint(poly: readonly PlanPoint[]): PlanPoint {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best: PlanPoint = poly[0]!, bestD = -1;
  const N = 16;
  for (let i = 1; i < N; i++) {
    for (let j = 1; j < N; j++) {
      const p: PlanPoint = [x0 + ((x1 - x0) * i) / N, y0 + ((y1 - y0) * j) / N];
      if (!insidePolygon(p, poly)) continue;
      const d = Math.min(...poly.map((a, k) => project(p, a, poly[(k + 1) % poly.length]!).away));
      if (d > bestD) { best = p; bestD = d; }
    }
  }
  return best;
}
