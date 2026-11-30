import type { Opening, Wall } from '@planform/scene-schema';
import { frame, type Span } from './spans';

export type Side = 'left' | 'right';
export interface MeshData { positions: Float32Array; normals: Float32Array; uvs: Float32Array; /** Triangles for each side's finish. */ groups: { side: Side; start: number; count: number }[] }

type P = [number, number, number];

/**
 * One wall with its openings cut out. The wall's face is divided into cells at every opening edge. Each cell is
 * solid or empty, and faces are made only where solid meets empty, so the result is closed.
 */
export function wallMesh(w: Wall, openings: readonly Opening[], span: Span): MeshData {
  const f = frame(w), half = w.thickness.value / 2, base = w.baseElevation.value, H = w.height.value;
  const holes = openings.map((o) => ({
    s0: Math.max(span.from, o.offset.value - o.width.value / 2), s1: Math.min(span.to, o.offset.value + o.width.value / 2),
    y0: o.sillHeight.value, y1: Math.min(H, o.sillHeight.value + o.height.value),
  })).filter((h) => h.s1 > h.s0 && h.y1 > h.y0);
  const uniq = (v: number[]) => [...new Set(v.map((x) => Math.round(x * 1e6) / 1e6))].sort((a, b) => a - b);
  const S = uniq([span.from, span.to, ...holes.flatMap((h) => [h.s0, h.s1])]);
  const Y = uniq([0, H, ...holes.flatMap((h) => [h.y0, h.y1])]);
  const solid = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= S.length - 1 || j >= Y.length - 1) return false;
    const s = (S[i]! + S[i + 1]!) / 2, y = (Y[j]! + Y[j + 1]!) / 2;
    return !holes.some((h) => s > h.s0 && s < h.s1 && y > h.y0 && y < h.y1);
  };
  const at = (s: number, y: number, d: number): P => [f.origin[0] + f.u[0] * s + f.left[0] * d, base + y, f.origin[1] + f.u[1] * s + f.left[1] * d];
  const out: Record<Side, { p: number[]; n: number[]; t: number[] }> = { left: { p: [], n: [], t: [] }, right: { p: [], n: [], t: [] } };
  const quad = (side: Side, a: P, b: P, c: P, d: P, n: P, uv: [number, number, number, number]) => {
    const cross: P = [
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ];
    const flip = cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2] < 0;
    const [u0, v0, u1, v1] = uv;
    const corners: [P, number, number][] = [[a, u0, v0], [b, u1, v0], [c, u1, v1], [d, u0, v1]];
    const order = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    const o = out[side];
    for (const k of order) {
      const [p, u, v] = corners[k]!;
      o.p.push(...p);
      o.n.push(...n);
      o.t.push(u, v);
    }
  };
  const L: P = [f.left[0], 0, f.left[1]], R: P = [-f.left[0], 0, -f.left[1]], E: P = [f.u[0], 0, f.u[1]], B: P = [-f.u[0], 0, -f.u[1]];
  for (let i = 0; i < S.length - 1; i++) {
    for (let j = 0; j < Y.length - 1; j++) {
      if (!solid(i, j)) continue;
      const s0 = S[i]!, s1 = S[i + 1]!, y0 = Y[j]!, y1 = Y[j + 1]!;
      quad('left', at(s0, y0, half), at(s1, y0, half), at(s1, y1, half), at(s0, y1, half), L, [s0, y0, s1, y1]);
      quad('right', at(s0, y0, -half), at(s1, y0, -half), at(s1, y1, -half), at(s0, y1, -half), R, [s0, y0, s1, y1]);
      if (!solid(i + 1, j)) quad('left', at(s1, y0, -half), at(s1, y0, half), at(s1, y1, half), at(s1, y1, -half), E, [-half, y0, half, y1]);
      if (!solid(i - 1, j)) quad('left', at(s0, y0, -half), at(s0, y0, half), at(s0, y1, half), at(s0, y1, -half), B, [-half, y0, half, y1]);
      if (!solid(i, j + 1)) quad('left', at(s0, y1, -half), at(s1, y1, -half), at(s1, y1, half), at(s0, y1, half), [0, 1, 0], [s0, -half, s1, half]);
      if (!solid(i, j - 1)) quad('left', at(s0, y0, -half), at(s1, y0, -half), at(s1, y0, half), at(s0, y0, half), [0, -1, 0], [s0, -half, s1, half]);
    }
  }
  const nl = out.left.p.length / 3, nr = out.right.p.length / 3;
  return {
    positions: new Float32Array([...out.left.p, ...out.right.p]), normals: new Float32Array([...out.left.n, ...out.right.n]),
    uvs: new Float32Array([...out.left.t, ...out.right.t]), groups: [{ side: 'left', start: 0, count: nl }, { side: 'right', start: nl, count: nr }],
  };
}

export function volume(m: Pick<MeshData, 'positions'>): number {
  const p = m.positions;
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9) as unknown as number[] as [number, number, number, number, number, number, number, number, number];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}
