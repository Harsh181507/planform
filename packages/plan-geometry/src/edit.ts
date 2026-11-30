import type { PlanGeometry, PlanOpening, PlanPoint, PlanWall } from '@planform/contracts';
import { dist, pointAt, project, wallLength } from './basics';

const SAME = 1;
const ON = 1.5;
export const MIN_WALL_PX = 4;

/** Ids are assigned where elements are created, so an element keeps its id all the way into the 3D file. */
export function newId(kind: 'wall' | 'open'): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(10));
  return `${kind}_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

const touched = (w: PlanWall): PlanWall => ({ ...w, confirmed: true });

/** Keeps every opening at the same place on the drawing when its wall changes, as far as the wall still reaches. */
function refit(openings: readonly PlanOpening[], before: PlanWall, after: PlanWall): PlanOpening[] {
  const length = wallLength(after);
  return openings.map((o) => {
    if (o.wallId !== after.id) return o;
    const along = project(pointAt(before, o.offset), after.start, after.end).along;
    const width = Math.min(o.width, length);
    return { ...o, width, offset: Math.min(Math.max(along, width / 2), length - width / 2) };
  });
}

function replace(g: PlanGeometry, next: Map<string, PlanWall>): PlanGeometry {
  let openings = g.openings;
  const walls = g.walls.map((w) => {
    const n = next.get(w.id);
    if (!n) return w;
    openings = refit(openings, w, n);
    return n;
  });
  return { walls, openings };
}

/** Moves one end. Walls joined at that end come along, and walls resting on the moved one stay on it. */
export function moveEnd(g: PlanGeometry, wallId: string, end: 'start' | 'end', to: PlanPoint): PlanGeometry {
  const w = g.walls.find((x) => x.id === wallId);
  if (!w) return g;
  const from = w[end];
  const next = new Map<string, PlanWall>();
  const put = (x: PlanWall, e: 'start' | 'end', p: PlanPoint) => next.set(x.id, touched({ ...(next.get(x.id) ?? x), [e]: p }));
  put(w, end, to);
  for (const o of g.walls) {
    if (o.id === w.id) continue;
    for (const e of ['start', 'end'] as const) if (dist(o[e], from) <= SAME) put(o, e, to);
  }
  for (const moved of [...next.values()]) {
    const before = g.walls.find((x) => x.id === moved.id)!;
    const length = wallLength(before);
    for (const o of g.walls) {
      if (next.has(o.id) || o.id === moved.id) continue;
      for (const e of ['start', 'end'] as const) {
        const hit = project(o[e], before.start, before.end);
        if (hit.away <= ON && hit.along > SAME && hit.along < length - SAME) {
          const p = meet(o, e, moved);
          if (dist(p, o[e]) > 1e-6) put(o, e, p);
        }
      }
    }
  }
  for (const x of next.values()) if (wallLength(x) < MIN_WALL_PX) return g;
  return replace(g, next);
}

/** A wall resting on another keeps its own direction and meets the other wherever it now runs. */
function meet(o: PlanWall, e: 'start' | 'end', on: PlanWall): PlanPoint {
  const rx = o.end[0] - o.start[0], ry = o.end[1] - o.start[1], sx = on.end[0] - on.start[0], sy = on.end[1] - on.start[1];
  const det = rx * sy - ry * sx;
  if (Math.abs(det) > 0.1 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) {
    const t = ((on.start[0] - o.start[0]) * sy - (on.start[1] - o.start[1]) * sx) / det;
    const p: PlanPoint = [o.start[0] + rx * t, o.start[1] + ry * t];
    if (project(p, on.start, on.end).away < 1e-6) return p;
  }
  return project(o[e], on.start, on.end).point;
}

/** Slides a wall sideways. Everything joined to it follows. */
export function moveWall(g: PlanGeometry, wallId: string, by: PlanPoint): PlanGeometry {
  const w = g.walls.find((x) => x.id === wallId);
  if (!w) return g;
  const l = wallLength(w);
  const n: PlanPoint = [-(w.end[1] - w.start[1]) / l, (w.end[0] - w.start[0]) / l];
  const d = by[0] * n[0] + by[1] * n[1];
  const shift = (p: PlanPoint): PlanPoint => [p[0] + n[0] * d, p[1] + n[1] * d];
  const next = new Map<string, PlanWall>([[w.id, touched({ ...w, start: shift(w.start), end: shift(w.end) })]]);
  for (const o of g.walls) {
    if (o.id === w.id) continue;
    for (const e of ['start', 'end'] as const) {
      if (project(o[e], w.start, w.end).away <= ON) next.set(o.id, touched({ ...(next.get(o.id) ?? o), [e]: shift(o[e]) }));
    }
  }
  for (const x of next.values()) if (wallLength(x) < MIN_WALL_PX) return g;
  return replace(g, next);
}

export function setWallLength(g: PlanGeometry, wallId: string, px: number): PlanGeometry {
  const w = g.walls.find((x) => x.id === wallId);
  return w && px >= MIN_WALL_PX ? moveEnd(g, wallId, 'end', pointAt(w, px)) : g;
}

export function updateWall(g: PlanGeometry, wallId: string, patch: Partial<Pick<PlanWall, 'thickness' | 'confirmed'>>): PlanGeometry {
  return { ...g, walls: g.walls.map((w) => (w.id === wallId ? { ...w, confirmed: true, ...patch } : w)) };
}

export function addWall(g: PlanGeometry, start: PlanPoint, end: PlanPoint, thickness: number): { geometry: PlanGeometry; id: string } | null {
  if (dist(start, end) < MIN_WALL_PX) return null;
  const id = newId('wall');
  return { id, geometry: { ...g, walls: [...g.walls, { id, start, end, thickness, confidence: 1, origin: 'user', confirmed: true }] } };
}

export function removeElement(g: PlanGeometry, id: string): PlanGeometry {
  return { walls: g.walls.filter((w) => w.id !== id), openings: g.openings.filter((o) => o.id !== id && o.wallId !== id) };
}

/** Where an opening of this width may sit: its wish, held inside the wall and off its neighbours. Null when there is no room. */
export function placeOpening(g: PlanGeometry, wallId: string, offset: number, width: number, ignore?: string): number | null {
  const w = g.walls.find((x) => x.id === wallId);
  if (!w) return null;
  const length = wallLength(w);
  const taken = g.openings.filter((o) => o.wallId === wallId && o.id !== ignore)
    .map((o) => [o.offset - o.width / 2, o.offset + o.width / 2] as const).sort((a, b) => a[0] - b[0]);
  let best: number | null = null, edge = 0;
  for (const [lo, hi] of [...taken, [length, length] as const]) {
    if (lo - edge >= width - 1e-6) {
      const at = Math.min(Math.max(offset, edge + width / 2), lo - width / 2);
      if (best === null || Math.abs(at - offset) < Math.abs(best - offset)) best = at;
    }
    edge = Math.max(edge, hi);
  }
  return best;
}

export function addOpening(g: PlanGeometry, wallId: string, kind: PlanOpening['kind'], offset: number, width: number) {
  const at = placeOpening(g, wallId, offset, width);
  if (at === null) return null;
  const id = newId('open');
  const opening: PlanOpening = { id, wallId, kind, offset: at, width, hinge: null, side: null, confidence: 1, origin: 'user', confirmed: true };
  return { id, geometry: { ...g, openings: [...g.openings, opening] } };
}

export function updateOpening(
  g: PlanGeometry, id: string, patch: Partial<Pick<PlanOpening, 'kind' | 'offset' | 'width' | 'hinge' | 'side' | 'confirmed'>>,
): PlanGeometry {
  const o = g.openings.find((x) => x.id === id);
  if (!o) return g;
  const width = patch.width ?? o.width;
  const at = placeOpening(g, o.wallId, patch.offset ?? o.offset, width, id);
  if (at === null) return g;
  return { ...g, openings: g.openings.map((x) => (x.id === id ? { ...x, confirmed: true, ...patch, width, offset: at } : x)) };
}

export interface Snap { point: PlanPoint; kind: 'end' | 'wall' | 'axis' | 'none' }

/** Wall ends first, then wall centrelines, then lining up with where the wall started. */
export function snap(g: PlanGeometry, p: PlanPoint, tol: number, opts: { from?: PlanPoint | null; exclude?: string } = {}): Snap {
  const walls = g.walls.filter((w) => w.id !== opts.exclude);
  let best: Snap | null = null, bestD = tol;
  for (const w of walls) {
    for (const e of [w.start, w.end]) {
      const d = dist(e, p);
      if (d < bestD) { best = { point: e, kind: 'end' }; bestD = d; }
    }
  }
  if (best) return best;
  const { from } = opts;
  let aligned: PlanPoint | null = null;
  if (from) {
    if (Math.abs(p[0] - from[0]) < tol) aligned = [from[0], p[1]];
    else if (Math.abs(p[1] - from[1]) < tol) aligned = [p[0], from[1]];
  }
  for (const w of walls) {
    const hit = project(aligned ?? p, w.start, w.end);
    if (hit.away >= bestD) continue;
    bestD = hit.away;
    best = { point: hit.point, kind: 'wall' };
    if (aligned && from) {
      // Straight from the start and exactly on the wall, where both are possible.
      const x = Math.abs(w.end[0] - w.start[0]) < 1e-6 && aligned[1] === from[1] ? w.start[0] : aligned[0];
      const y = Math.abs(w.end[1] - w.start[1]) < 1e-6 && aligned[0] === from[0] ? w.start[1] : aligned[1];
      if (project([x, y], w.start, w.end).away < 1e-6) best = { point: [x, y], kind: 'wall' };
    }
  }
  return best ?? (aligned ? { point: aligned, kind: 'axis' } : { point: p, kind: 'none' });
}

/** Elements a person should look at before building. */
export const needsReview = (e: { confidence: number; confirmed: boolean; origin: string }) =>
  e.origin === 'detected' && !e.confirmed && e.confidence < 0.7;
