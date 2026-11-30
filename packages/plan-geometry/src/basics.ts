import type { PlanCalibration, PlanPoint, PlanWall } from '@planform/contracts';

export const dist = (a: PlanPoint, b: PlanPoint) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const wallLength = (w: Pick<PlanWall, 'start' | 'end'>) => dist(w.start, w.end);

export function pointAt(w: Pick<PlanWall, 'start' | 'end'>, d: number): PlanPoint {
  const t = d / (wallLength(w) || 1);
  return [w.start[0] + (w.end[0] - w.start[0]) * t, w.start[1] + (w.end[1] - w.start[1]) * t];
}

/** Nearest point on a segment, as distance along it and distance from it. */
export function project(p: PlanPoint, a: PlanPoint, b: PlanPoint): { along: number; away: number; point: PlanPoint } {
  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
  const t = len2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  const point: PlanPoint = [a[0] + dx * t, a[1] + dy * t];
  return { along: t * Math.sqrt(len2), away: dist(p, point), point };
}

/** Null when nothing gives the draft a size. Photographs have a nominal one. */
export const draftScale = (c: PlanCalibration | null, pixelsPerMeter?: number | null): number | null =>
  (c ? c.distanceMeters / dist(c.pointA, c.pointB) : pixelsPerMeter ? 1 / pixelsPerMeter : null);
export const metersPerPixel = (c: PlanCalibration) => c.distanceMeters / dist(c.pointA, c.pointB);

export function insidePolygon(p: PlanPoint, poly: readonly PlanPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
