import type { SceneDocument, SceneObject, Vec2 } from '@planform/scene-schema';
import { frame, wallSpans } from './spans';

/** A box standing on the floor plan, possibly turned. u is its local X direction in (x, z). */
export interface Collider { id: string; center: Vec2; half: Vec2; u: Vec2; bottom: number; top: number }

export const PLAYER = { radius: 0.22, height: 1.75, eye: 1.62, step: 0.12 } as const;

export function wallColliders(scene: SceneDocument): Collider[] {
  const spans = wallSpans(scene.walls);
  return scene.walls.flatMap((w) => {
    const f = frame(w), span = spans.get(w.id)!, base = w.baseElevation.value;
    // Doors stand open in the walkthrough. Windows stop you, as does a passage too low or too high off the floor.
    const gaps = scene.openings
      .filter((o) => o.wallId === w.id && o.kind !== 'window' && o.sillHeight.value <= PLAYER.step && o.sillHeight.value + o.height.value >= PLAYER.height)
      .map((o) => [o.offset.value - o.width.value / 2, o.offset.value + o.width.value / 2] as const).sort((a, b) => a[0] - b[0]);
    const out: Collider[] = [];
    let s = span.from;
    for (const [lo, hi] of [...gaps, [span.to, span.to] as const]) {
      if (lo - s > 1e-4) {
        const mid = (s + lo) / 2;
        out.push({
          id: w.id, center: [f.origin[0] + f.u[0] * mid, f.origin[1] + f.u[1] * mid], half: [(lo - s) / 2, w.thickness.value / 2], u: f.u, bottom: base, top: base + w.height.value,
        });
      }
      s = Math.max(s, hi);
    }
    return out;
  });
}

export function objectCollider(o: SceneObject): Collider {
  const [x, y, z] = o.transform.position, t = o.transform.rotation[1];
  return {
    id: o.id, center: [x, z], half: [o.dimensions.width.value / 2, o.dimensions.depth.value / 2], u: [Math.cos(t), -Math.sin(t)], bottom: y, top: y + o.dimensions.height.value,
  };
}

/** Everything that stops a person walking on the floor: not rugs, and not lamps above their head. */
export function walkColliders(scene: SceneDocument, floor = 0): Collider[] {
  const objects = scene.objects.filter((o) => o.collision === 'box').map(objectCollider);
  return [...wallColliders(scene), ...objects].filter((c) => c.top > floor + PLAYER.step && c.bottom < floor + PLAYER.height);
}

/** Smallest push that takes a circle out of a box, or null when they do not touch. */
function separate(p: Vec2, r: number, c: Collider): Vec2 | null {
  const v: Vec2 = [-c.u[1], c.u[0]], dx = p[0] - c.center[0], dz = p[1] - c.center[1];
  const a = dx * c.u[0] + dz * c.u[1], b = dx * v[0] + dz * v[1];
  const qa = Math.max(-c.half[0], Math.min(c.half[0], a)), qb = Math.max(-c.half[1], Math.min(c.half[1], b));
  let na = a - qa, nb = b - qb, push: number;
  const d = Math.hypot(na, nb);
  if (d >= r) return null;
  if (d > 1e-9) {
    push = (r - d) / d;
    na *= push;
    nb *= push;
  } else {
    // The centre is inside: leave by the nearest face.
    const ea = c.half[0] - Math.abs(a), eb = c.half[1] - Math.abs(b);
    [na, nb] = ea < eb ? [Math.sign(a || 1) * (ea + r), 0] : [0, Math.sign(b || 1) * (eb + r)];
  }
  return [na * c.u[0] + nb * v[0], na * c.u[1] + nb * v[1]];
}

/** Walks a circle, sliding along what it touches. Steps are shorter than the circle, so nothing is jumped through. */
export function walk(from: Vec2, by: Vec2, colliders: readonly Collider[], radius: number = PLAYER.radius): Vec2 {
  const n = Math.max(1, Math.ceil(Math.hypot(by[0], by[1]) / (radius * 0.5)));
  let p: Vec2 = from;
  for (let k = 0; k < n; k++) {
    const before: Vec2 = p;
    p = [p[0] + by[0] / n, p[1] + by[1] / n];
    let touching = false;
    for (let i = 0; i < 6; i++) {
      touching = false;
      for (const c of colliders) {
        const d = separate(p, radius, c);
        if (!d || Math.hypot(d[0], d[1]) < 1e-7) continue;
        p = [p[0] + d[0], p[1] + d[1]];
        touching = true;
      }
      if (!touching) break;
    }
    // Pinched between things that push against each other: stay put.
    if (touching && colliders.some((c) => { const d = separate(p, radius, c); return d && Math.hypot(d[0], d[1]) > 1e-3; })) return before;
  }
  return p;
}

const corners = (c: Collider): Vec2[] => {
  const v: Vec2 = [-c.u[1], c.u[0]];
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => [
    c.center[0] + c.u[0] * c.half[0] * i! + v[0] * c.half[1] * j!, c.center[1] + c.u[1] * c.half[0] * i! + v[1] * c.half[1] * j!,
  ]);
};

/** Separating-axis test. Touching is not overlapping. */
export function overlap(a: Collider, b: Collider, slack = 0.005): boolean {
  if (a.top <= b.bottom + slack || b.top <= a.bottom + slack) return false;
  const ca = corners(a), cb = corners(b);
  for (const axis of [a.u, [-a.u[1], a.u[0]], b.u, [-b.u[1], b.u[0]]] as Vec2[]) {
    const proj = (pts: Vec2[]) => pts.map((p) => p[0] * axis[0] + p[1] * axis[1]);
    const pa = proj(ca), pb = proj(cb);
    if (Math.max(...pa) <= Math.min(...pb) + slack || Math.max(...pb) <= Math.min(...pa) + slack) return false;
  }
  return true;
}

/** What an object runs into: walls, and other solid objects. */
export function objectConflicts(scene: SceneDocument, objectId: string): { walls: string[]; objects: string[] } {
  const o = scene.objects.find((x) => x.id === objectId);
  if (!o || o.collision === 'none') return { walls: [], objects: [] };
  const me = objectCollider(o);
  return {
    walls: [...new Set(wallColliders(scene).filter((w) => overlap(me, w)).map((w) => w.id))],
    objects: scene.objects.filter((x) => x.id !== o.id && x.collision === 'box' && overlap(me, objectCollider(x))).map((x) => x.id),
  };
}
