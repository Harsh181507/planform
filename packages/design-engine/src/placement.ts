import { inset } from '@planform/plan-geometry';
import { catalogItem, objectCollider, overlap, PLAYER, placeItem, wallColliders, type CatalogItem, type Collider } from '@planform/scene-geometry';
import { pointInPolygon, signedArea, type Room, type SceneDocument, type SceneObject, type Vec2 } from '@planform/scene-schema';

/** What has to stay clear in front of and behind every door. */
const DOOR_CLEAR = 0.85;
const GRID = 0.12;

export interface Spot { position: [number, number, number]; turn: number }
interface Edge { a: Vec2; b: Vec2; u: Vec2; /** Into the room. */ n: Vec2; length: number; wallId: string | null }

/** A room as a designer sees it: the faces of its walls, its doors, and what already stands in it. */
export class RoomSpace {
  readonly polygon: Vec2[];
  readonly edges: Edge[];
  readonly ceiling: number;
  private readonly walls: Collider[];
  private readonly doorZones: Collider[];
  private readonly windows: { wallId: string; from: number; to: number; sill: number; top: number }[];

  constructor(readonly scene: SceneDocument, readonly room: Room) {
    const byId = new Map(scene.walls.map((w) => [w.id, w]));
    const ring = signedArea(room.boundary) < 0 ? [...room.boundary].reverse() : room.boundary;
    const near = (a: Vec2, b: Vec2) => {
      const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let best: string | null = null, d = 0.35;
      for (const id of room.wallIds) {
        const w = byId.get(id);
        if (!w) continue;
        const k = distance(mid, w.start, w.end);
        if (k < d) { d = k; best = id; }
      }
      return best;
    };
    const ids = ring.map((p, i) => near(p, ring[(i + 1) % ring.length]!));
    this.polygon = inset(ring, ids.map((id) => (id ? byId.get(id)!.thickness.value : 0.12))) ?? ring;
    this.edges = this.polygon.map((a, i) => {
      const b = this.polygon[(i + 1) % this.polygon.length]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
      const u: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      return { a, b, u, n: [-u[1], u[0]] as Vec2, length, wallId: this.polygon.length === ring.length ? ids[i]! : near(a, b) };
    }).filter((e) => e.length > 0.25);
    this.walls = wallColliders(scene);
    this.ceiling = scene.slabs.find((s) => s.roomId === room.id && s.kind === 'ceiling')?.elevation.value ?? scene.levels[0]!.height.value;
    this.doorZones = [];
    this.windows = [];
    for (const o of scene.openings) {
      const w = byId.get(o.wallId);
      if (!w) continue;
      const len = Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]), u: Vec2 = [(w.end[0] - w.start[0]) / len, (w.end[1] - w.start[1]) / len];
      const c: Vec2 = [w.start[0] + u[0] * o.offset.value, w.start[1] + u[1] * o.offset.value];
      if (o.kind === 'window') this.windows.push({ wallId: w.id, from: o.offset.value - o.width.value / 2, to: o.offset.value + o.width.value / 2, sill: o.sillHeight.value, top: o.sillHeight.value + o.height.value });
      else this.doorZones.push({ id: o.id, center: c, half: [o.width.value / 2 + 0.05, w.thickness.value / 2 + DOOR_CLEAR], u, bottom: 0, top: 2 });
    }
  }

  get area() { return Math.abs(signedArea(this.polygon)); }

  /** Where the object may stand, given everything else. Rugs lie under things and may go anywhere on the floor. */
  fits(o: SceneObject, others: readonly SceneObject[], opts: { window?: boolean } = {}): boolean {
    const c = objectCollider(o);
    if (!corners(c).every((p) => pointInPolygon(shrink(p, c.center), this.polygon))) return false;
    if (o.collision === 'none') return true;
    if (this.walls.some((w) => overlap(c, w, 0.004))) return false;
    if (c.bottom < 1.9 && this.doorZones.some((d) => overlap(c, d))) return false;
    if (others.some((x) => x.id !== o.id && x.collision === 'box' && overlap(c, objectCollider(x)))) return false;
    return opts.window === true || !this.coversWindow(o, c);
  }

  private coversWindow(o: SceneObject, c: Collider): boolean {
    for (const w of this.windows) {
      if (c.top <= w.sill + 0.1 || c.bottom >= w.top) continue;
      const wall = this.scene.walls.find((x) => x.id === w.wallId)!;
      const len = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]), u: Vec2 = [(wall.end[0] - wall.start[0]) / len, (wall.end[1] - wall.start[1]) / len];
      const mid = (w.from + w.to) / 2;
      const zone: Collider = { id: w.wallId, center: [wall.start[0] + u[0] * mid, wall.start[1] + u[1] * mid], half: [(w.to - w.from) / 2, wall.thickness.value / 2 + 0.35], u, bottom: w.sill, top: w.top };
      if (overlap(c, zone)) return true;
    }
    return false;
  }

  /** No wall stands between two places. */
  sees(from: readonly number[], to: readonly number[]): boolean {
    const n = Math.ceil(Math.hypot(to[0]! - from[0]!, to[2]! - from[2]!) / 0.05);
    for (let i = 1; i < n; i++) {
      const p: Vec2 = [from[0]! + ((to[0]! - from[0]!) * i) / n, from[2]! + ((to[2]! - from[2]!) * i) / n];
      if (this.walls.some((w) => w.top > 1 && w.bottom < 1 && gap(p, w) === 0)) return false;
    }
    return true;
  }

  /** Every door of the room can still be reached from every other, and from most of the floor. */
  walkable(objects: readonly SceneObject[]): boolean {
    const solid = [...this.walls, ...objects.filter((o) => o.collision === 'box').map(objectCollider)].filter((c) => c.top > PLAYER.step && c.bottom < PLAYER.height);
    const xs = this.polygon.map((p) => p[0]), zs = this.polygon.map((p) => p[1]);
    const x0 = Math.min(...xs), z0 = Math.min(...zs), nx = Math.ceil((Math.max(...xs) - x0) / GRID), nz = Math.ceil((Math.max(...zs) - z0) / GRID);
    if (nx * nz > 60_000) return true;
    const free = new Uint8Array(nx * nz);
    let count = 0;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const p: Vec2 = [x0 + (i + 0.5) * GRID, z0 + (j + 0.5) * GRID];
        if (!pointInPolygon(p, this.polygon) || solid.some((c) => gap(p, c) < PLAYER.radius + 0.03)) continue;
        free[i * nz + j] = 1;
        count++;
      }
    }
    if (!count) return false;
    const doors = this.doorZones.filter((d) => this.polygon.some((_, k) => distance(d.center, this.polygon[k]!, this.polygon[(k + 1) % this.polygon.length]!) < 0.4));
    const seeds = doors.map((d) => nearest(d.center)).filter((k): k is number => k !== null);
    const start = seeds[0] ?? free.indexOf(1);
    const seen = new Uint8Array(nx * nz), queue = [start];
    seen[start] = 1;
    let reached = 0;
    while (queue.length) {
      const k = queue.pop()!, i = Math.floor(k / nz), j = k % nz;
      reached++;
      for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const m = a * nz + b;
        if (free[m] && !seen[m]) { seen[m] = 1; queue.push(m); }
      }
    }
    return seeds.every((k) => seen[k]) && reached >= count * 0.75;

    function nearest(c: Vec2): number | null {
      let best: number | null = null, d = 1.1;
      for (let k = 0; k < free.length; k++) {
        if (!free[k]) continue;
        const e = Math.hypot(x0 + (Math.floor(k / nz) + 0.5) * GRID - c[0], z0 + ((k % nz) + 0.5) * GRID - c[1]);
        if (e < d) { d = e; best = k; }
      }
      return best;
    }
  }

  /** Places with the back to a wall, best first. */
  alongWalls(item: CatalogItem, size: CatalogItem['size'], seed: number, y = 0): Spot[] {
    const out: (Spot & { score: number })[] = [];
    this.edges.forEach((e, k) => {
      const turn = facing(e.n);
      for (let s = size.width / 2 + 0.02; s <= e.length - size.width / 2 - 0.02 + 1e-9; s += 0.1) {
        const d = size.depth / 2 + 0.012;
        out.push({
          position: round([e.a[0] + e.u[0] * s + e.n[0] * d, y, e.a[1] + e.u[1] * s + e.n[1] * d]), turn,
          // The middle of a long wall, with the seed choosing between walls.
          score: e.length * 0.5 - Math.abs(s - e.length / 2) * 0.6 + jitter(seed, k) * 2.2 + (CORNER.has(item.id) ? Math.abs(s - e.length / 2) * 1.4 : 0),
        });
      }
    });
    return out.sort((a, b) => b.score - a.score);
  }

  /** Places on the open floor, nearest the middle first. */
  onFloor(seed: number): Spot[] {
    const xs = this.polygon.map((p) => p[0]), zs = this.polygon.map((p) => p[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const cx = this.polygon.reduce((s, p) => s + p[0], 0) / this.polygon.length, cz = this.polygon.reduce((s, p) => s + p[1], 0) / this.polygon.length;
    const base = facing(this.edges.reduce((a, b) => (b.length > a.length ? b : a)).n);
    const out: (Spot & { score: number })[] = [];
    for (let x = x0 + 0.3; x < x1; x += 0.25) {
      for (let z = z0 + 0.3; z < z1; z += 0.25) {
        if (!pointInPolygon([x, z], this.polygon)) continue;
        for (const quarter of [0, Math.PI / 2]) out.push({ position: round([x, 0, z]), turn: wrap(base + quarter), score: -Math.hypot(x - cx, z - cz) + jitter(seed, out.length) * 0.4 });
      }
    }
    return out.sort((a, b) => b.score - a.score);
  }

  wallSpans(minimum: number): { edge: Edge; from: number; to: number }[] {
    const out: { edge: Edge; from: number; to: number }[] = [];
    for (const edge of this.edges) {
      const wall = this.scene.walls.find((w) => w.id === edge.wallId);
      const cuts: [number, number][] = [];
      if (wall) {
        const len = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]), u: Vec2 = [(wall.end[0] - wall.start[0]) / len, (wall.end[1] - wall.start[1]) / len];
        for (const o of this.scene.openings.filter((x) => x.wallId === wall.id)) {
          const ends = [o.offset.value - o.width.value / 2 - 0.06, o.offset.value + o.width.value / 2 + 0.06].map((d) => {
            const p: Vec2 = [wall.start[0] + u[0] * d, wall.start[1] + u[1] * d];
            return (p[0] - edge.a[0]) * edge.u[0] + (p[1] - edge.a[1]) * edge.u[1];
          }).sort((a, b) => a - b);
          cuts.push([ends[0]!, ends[1]!]);
        }
      }
      let from = 0.01;
      for (const [a, b] of [...cuts.sort((p, q) => p[0] - q[0]), [edge.length - 0.01, edge.length] as [number, number]]) {
        if (a - from >= minimum) out.push({ edge, from, to: Math.min(a, edge.length - 0.01) });
        from = Math.max(from, b);
      }
    }
    return out;
  }
}

const CORNER = new Set(['plant', 'floor-lamp']);
/** On the open floor rather than against a wall. */
export const FLOOR_ITEMS = new Set(['coffee-table', 'dining-table', 'rug', 'kitchen-island', 'pendant']);

export function make(item: string, level: string, spot: Spot): SceneObject {
  const o = placeItem(item, level, spot.position, spot.turn);
  return { ...o, provenance: { origin: 'design-ai', confidence: 1, confirmed: false } };
}

/** Turn that puts an object's back (local -Z) against a wall whose inward normal is n. */
export const facing = (n: Vec2): number => wrap(Math.atan2(n[0], n[1]));
const wrap = (t: number) => Math.round((((t + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) * 1e4 - Math.PI * 1e4) / 1e4;
const round = (p: [number, number, number]) => p.map((v) => Math.round(v * 1000) / 1000) as [number, number, number];
export const forward = (turn: number): Vec2 => [Math.sin(turn), Math.cos(turn)];
export const rightOf = (turn: number): Vec2 => [Math.cos(turn), -Math.sin(turn)];
export function jitter(seed: number, k: number): number {
  const x = Math.sin(seed * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
function distance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}
const corners = (c: Collider): Vec2[] => {
  const v: Vec2 = [-c.u[1], c.u[0]];
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([i, j]) => [c.center[0] + c.u[0] * c.half[0] * i! + v[0] * c.half[1] * j!, c.center[1] + c.u[1] * c.half[0] * i! + v[1] * c.half[1] * j!]);
};
/** A hair inwards, so that flush against a wall counts as inside. */
const shrink = (p: Vec2, c: Vec2): Vec2 => { const d = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1; return [p[0] + ((c[0] - p[0]) / d) * 0.01, p[1] + ((c[1] - p[1]) / d) * 0.01]; };
function gap(p: Vec2, c: Collider): number {
  const dx = p[0] - c.center[0], dz = p[1] - c.center[1], a = Math.abs(dx * c.u[0] + dz * c.u[1]) - c.half[0], b = Math.abs(-dx * c.u[1] + dz * c.u[0]) - c.half[1];
  return Math.hypot(Math.max(0, a), Math.max(0, b));
}
export const known = (id: string) => catalogItem(id)!;
