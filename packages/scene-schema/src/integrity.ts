import { sceneShape, type SceneDocument } from './document';
import { distance, EPS, selfIntersects, signedArea } from './geometry';
import type { Vec2 } from './primitives';

export interface SceneIssue { path: string; code: string; message: string }
export type ValidationResult = { ok: true; scene: SceneDocument } | { ok: false; issues: SceneIssue[] };

const MIN_WALL = 0.01;
const MIN_AREA = 1e-4;

/** Shape first, then relations. Relations are only meaningful on a well-shaped document. */
export function validateScene(input: unknown): ValidationResult {
  const parsed = sceneShape.safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code, message: i.message })) };
  }
  const issues = checkIntegrity(parsed.data);
  return issues.length ? { ok: false, issues } : { ok: true, scene: parsed.data };
}

export function checkIntegrity(s: SceneDocument): SceneIssue[] {
  const issues: SceneIssue[] = [];
  const add = (path: string, code: string, message: string) => { issues.push({ path, code, message }); };

  const seen = new Set<string>();
  const collect = (key: string, items: readonly { id: string }[]) => {
    const ids = new Set<string>();
    items.forEach((e, i) => {
      if (seen.has(e.id)) add(`${key}.${i}.id`, 'duplicate_id', `${e.id} is used more than once`);
      seen.add(e.id);
      ids.add(e.id);
    });
    return ids;
  };
  const levels = collect('levels', s.levels), rooms = collect('rooms', s.rooms), walls = collect('walls', s.walls);
  collect('openings', s.openings);
  collect('slabs', s.slabs);
  collect('stairs', s.stairs);
  collect('objects', s.objects);
  collect('lights', s.lights);
  const materials = collect('materials', s.materials), textures = collect('textures', s.textures), meshes = collect('meshes', s.meshes);

  const ref = (set: Set<string>, value: string | null, path: string) => {
    if (value !== null && !set.has(value)) add(path, 'dangling_reference', `${value} does not exist`);
  };
  const poly = (p: readonly Vec2[], path: string) => {
    if (selfIntersects(p)) add(path, 'self_intersection', 'polygon crosses itself');
    else if (Math.abs(signedArea(p)) < MIN_AREA) add(path, 'degenerate_polygon', 'polygon has no area');
  };

  s.walls.forEach((w, i) => {
    ref(levels, w.levelId, `walls.${i}.levelId`);
    ref(materials, w.materials.left, `walls.${i}.materials.left`);
    ref(materials, w.materials.right, `walls.${i}.materials.right`);
    if (distance(w.start, w.end) < MIN_WALL) add(`walls.${i}`, 'zero_length_wall', 'wall has no length');
  });

  const wallById = new Map(s.walls.map((w) => [w.id, w]));
  const placed = new Map<string, { lo: number; hi: number; bottom: number; top: number; id: string }[]>();
  s.openings.forEach((o, i) => {
    ref(walls, o.wallId, `openings.${i}.wallId`);
    const w = wallById.get(o.wallId);
    if (!w) return;
    const lo = o.offset.value - o.width.value / 2, hi = o.offset.value + o.width.value / 2;
    const bottom = o.sillHeight.value, top = bottom + o.height.value;
    if (lo < -EPS || hi > distance(w.start, w.end) + EPS) {
      add(`openings.${i}`, 'opening_outside_wall', 'opening extends past the end of its wall');
    }
    if (top > w.height.value + EPS) add(`openings.${i}`, 'opening_above_wall', 'opening is taller than its wall');
    const others = placed.get(o.wallId) ?? [];
    for (const x of others) {
      const overlaps = lo < x.hi - EPS && hi > x.lo + EPS && bottom < x.top - EPS && top > x.bottom + EPS;
      if (overlaps) add(`openings.${i}`, 'opening_overlap', `overlaps ${x.id}`);
    }
    others.push({ lo, hi, bottom, top, id: o.id });
    placed.set(o.wallId, others);
  });

  s.rooms.forEach((r, i) => {
    ref(levels, r.levelId, `rooms.${i}.levelId`);
    r.wallIds.forEach((w, j) => ref(walls, w, `rooms.${i}.wallIds.${j}`));
    poly(r.boundary, `rooms.${i}.boundary`);
  });
  s.slabs.forEach((x, i) => {
    ref(levels, x.levelId, `slabs.${i}.levelId`);
    ref(rooms, x.roomId, `slabs.${i}.roomId`);
    ref(materials, x.materialId, `slabs.${i}.materialId`);
    poly(x.polygon, `slabs.${i}.polygon`);
  });
  s.stairs.forEach((x, i) => {
    ref(levels, x.fromLevelId, `stairs.${i}.fromLevelId`);
    ref(levels, x.toLevelId, `stairs.${i}.toLevelId`);
    poly(x.footprint, `stairs.${i}.footprint`);
  });
  s.objects.forEach((o, i) => {
    ref(levels, o.levelId, `objects.${i}.levelId`);
    ref(rooms, o.roomId, `objects.${i}.roomId`);
    ref(meshes, o.meshId, `objects.${i}.meshId`);
    for (const [slot, m] of Object.entries(o.materials)) ref(materials, m, `objects.${i}.materials.${slot}`);
    if (o.meshId === null && o.catalogItemId === null) add(`objects.${i}`, 'no_geometry', 'object needs a mesh or a catalog item');
  });
  s.materials.forEach((m, i) => {
    for (const [slot, t] of Object.entries(m.maps)) ref(textures, t, `materials.${i}.maps.${slot}`);
  });
  if (s.metadata.scaleStatus === 'metric' && s.calibration.length === 0) {
    add('metadata.scaleStatus', 'uncalibrated_metric', 'metric scale needs at least one calibration');
  }
  return issues;
}
