import type { PlanGeometry, PlanSettings } from '@planform/contracts';
import { wallLength } from './basics';

export interface PlanIssue { elementId: string | null; code: string; message: string }

/** Problems that would make an invalid scene. Found here first so they can be shown on the drawing. */
export function checkPlan(g: PlanGeometry, settings: PlanSettings): PlanIssue[] {
  const out: PlanIssue[] = [];
  const walls = new Map(g.walls.map((w) => [w.id, w]));
  const ids = new Set<string>();
  for (const e of [...g.walls, ...g.openings]) {
    if (ids.has(e.id)) out.push({ elementId: e.id, code: 'duplicate_id', message: 'Two elements share an id' });
    ids.add(e.id);
  }
  if (!g.walls.length) out.push({ elementId: null, code: 'no_walls', message: 'Draw at least one wall' });
  for (const w of g.walls) if (wallLength(w) < 1) out.push({ elementId: w.id, code: 'zero_length_wall', message: 'This wall has no length' });

  const byWall = new Map<string, PlanGeometry['openings']>();
  for (const o of g.openings) {
    const w = walls.get(o.wallId);
    if (!w) {
      out.push({ elementId: o.id, code: 'orphan_opening', message: 'This opening has no wall' });
      continue;
    }
    if (o.offset - o.width / 2 < -0.01 || o.offset + o.width / 2 > wallLength(w) + 0.01) {
      out.push({ elementId: o.id, code: 'opening_outside_wall', message: 'This opening runs past the end of its wall' });
    }
    byWall.set(o.wallId, [...(byWall.get(o.wallId) ?? []), o]);
  }
  for (const list of byWall.values()) {
    list.sort((a, b) => a.offset - b.offset);
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1]!, b = list[i]!;
      if (a.offset + a.width / 2 > b.offset - b.width / 2 + 0.01) {
        out.push({ elementId: b.id, code: 'opening_overlap', message: 'Two openings overlap on this wall' });
      }
    }
  }
  if (settings.doorHeight.value > settings.wallHeight.value) {
    out.push({ elementId: null, code: 'door_too_tall', message: 'Doors are taller than the walls' });
  }
  if (settings.windowSill.value + settings.windowHeight.value > settings.wallHeight.value) {
    out.push({ elementId: null, code: 'window_too_tall', message: 'Windows reach above the walls' });
  }
  return out;
}
