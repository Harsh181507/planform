import type { Vec2, Wall } from '@planform/scene-schema';

const JOIN = 1e-3;
const SQUARE = 0.985;

export interface Frame { origin: Vec2; u: Vec2; /** Left of travel, seen from above. */ left: Vec2; length: number }
export function frame(w: Pick<Wall, 'start' | 'end'>): Frame {
  const dx = w.end[0] - w.start[0], dz = w.end[1] - w.start[1], length = Math.hypot(dx, dz);
  const u: Vec2 = [dx / length, dz / length];
  return { origin: w.start, u, left: [u[1], -u[0]], length };
}

export interface Span { from: number; to: number }
const near = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < JOIN;

/**
 * How far each wall really runs, so that walls fill their corners without overlapping. At a corner one wall
 * runs through and the others stop at its face. The thicker wall runs through, then the lower id.
 */
export function wallSpans(walls: readonly Wall[]): Map<string, Span> {
  const frames = new Map(walls.map((w) => [w.id, frame(w)]));
  const rank = (a: Wall, b: Wall) => b.thickness.value - a.thickness.value || (a.id < b.id ? -1 : 1);
  const out = new Map<string, Span>();
  for (const w of walls) {
    const f = frames.get(w.id)!;
    const grow = (p: Vec2): number => {
      const sine = (o: Wall) => Math.abs(f.u[0] * frames.get(o.id)!.u[1] - f.u[1] * frames.get(o.id)!.u[0]);
      const met = walls.filter((o) => o !== w && (near(o.start, p) || near(o.end, p)));
      if (met.length) {
        const owner = [w, ...met].sort(rank)[0]!;
        const crossing = met.filter((o) => sine(o) > 0.05);
        if (owner === w) {
          if (!crossing.length || met.length > crossing.length) return 0;
          return Math.max(...crossing.map((o) => (o.thickness.value / 2) * (sine(o) > SQUARE ? 1 : Math.min(1.5, 1 / Math.max(0.3, sine(o))) * 0.5)));
        }
        const s = sine(owner);
        if (s <= 0.05) return 0;
        return s > SQUARE ? -owner.thickness.value / 2 : 0;
      }
      // Resting on the side of another wall.
      let cut = 0;
      for (const o of walls) {
        if (o === w) continue;
        const g = frames.get(o.id)!, s = sine(o);
        const along = (p[0] - g.origin[0]) * g.u[0] + (p[1] - g.origin[1]) * g.u[1];
        const away = Math.abs((p[0] - g.origin[0]) * g.left[0] + (p[1] - g.origin[1]) * g.left[1]);
        if (away < JOIN && along > JOIN && along < g.length - JOIN && s > 0.3) cut = Math.max(cut, o.thickness.value / 2 / s);
      }
      return -cut;
    };
    const a = grow(w.start), b = grow(w.end);
    const from = -a, to = f.length + b;
    out.set(w.id, to - from > 0.02 ? { from, to } : { from: 0, to: f.length });
  }
  return out;
}
