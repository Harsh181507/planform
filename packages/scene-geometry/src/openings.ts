import type { Opening, Wall } from '@planform/scene-schema';
import { frame } from './spans';

export interface Box { center: [number, number, number]; size: [number, number, number]; /** Radians about Y. */ turn: number; part: 'door' | 'frame' | 'glass' }

const GAP = 0.004;

/** What stands in an opening: a door leaf, or a window frame with glass. Matches the GLB generator. */
export function openingBoxes(o: Opening, w: Wall, doorsOpen = false): Box[] {
  if (o.kind === 'void') return [];
  const f = frame(w), half = o.width.value / 2, c = o.offset.value;
  const y0 = w.baseElevation.value + o.sillHeight.value, y1 = Math.min(y0 + o.height.value, w.baseElevation.value + w.height.value);
  // Local X runs along the wall. Turning by t about Y takes X to (cos t, -sin t) in X and Z.
  const turn = Math.atan2(-f.u[1], f.u[0]);
  const box = (part: Box['part'], s0: number, s1: number, b0: number, b1: number, depth: number): Box => {
    const s = (s0 + s1) / 2;
    return { part, center: [f.origin[0] + f.u[0] * s, (b0 + b1) / 2, f.origin[1] + f.u[1] * s], size: [s1 - s0, b1 - b0, depth], turn };
  };
  if (o.kind === 'door') {
    const leaf = box('door', c - half + GAP, c + half - GAP, y0 + GAP, y1 - GAP, 0.04);
    if (!doorsOpen) return [leaf];
    // Opened square to the wall, hung on the side nearer the wall's start.
    const s = c - half + 0.02, d = half + 0.02;
    return [{ ...leaf, center: [f.origin[0] + f.u[0] * s + f.left[0] * d, leaf.center[1], f.origin[1] + f.u[1] * s + f.left[1] * d], turn: turn + Math.PI / 2 }];
  }
  const e = Math.min(0.05, half * 0.3, (y1 - y0) * 0.2), depth = Math.min(0.07, w.thickness.value * 0.8);
  return [
    box('frame', c - half + GAP, c - half + e, y0 + GAP, y1 - GAP, depth), box('frame', c + half - e, c + half - GAP, y0 + GAP, y1 - GAP, depth),
    box('frame', c - half + e, c + half - e, y0 + GAP, y0 + e, depth), box('frame', c - half + e, c + half - e, y1 - e, y1 - GAP, depth),
    box('glass', c - half + e, c + half - e, y0 + e, y1 - e, 0.008),
  ];
}
