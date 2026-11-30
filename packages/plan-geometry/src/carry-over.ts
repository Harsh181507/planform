import { applyOperations, pointInPolygon, type Measured, type SceneDocument, type Vec2 } from '@planform/scene-schema';
import { interiorPoint } from './rooms';

/**
 * A plan that is corrected and built again must not cost the design work done on the last build. Structure comes
 * from the new scene. Furniture, finishes, lights and sizes set by hand in 3D come from the old one.
 */
export function carryOver(old: SceneDocument, next: SceneDocument): SceneDocument {
  // Photographs read again are a new room in a new frame. Nothing in it can be matched to the old one.
  if (next.metadata.sourceType === 'ROOM_PHOTOS' && !next.walls.some((w) => old.walls.some((o) => o.id === w.id))) return next;
  const map = mapping(old, next);
  const levels = new Set(next.levels.map((l) => l.id)), level = next.levels[0]!.id;
  const byUser = (was: Measured, now: Measured) => (was.source === 'user' ? was : now);

  const known = new Map(next.materials.map((m) => [m.id, m]));
  for (const m of old.materials) known.set(m.id, m);
  const oldWalls = new Map(old.walls.map((w) => [w.id, w])), oldOpenings = new Map(old.openings.map((o) => [o.id, o]));

  const roomBefore = new Map<string, string>();
  for (const r of old.rooms) {
    const p = map(interiorPoint(r.boundary));
    const now = next.rooms.find((n) => ![...roomBefore.values()].includes(n.id) && pointInPolygon(p, n.boundary));
    if (now) roomBefore.set(r.id, now.id);
  }
  const finish = new Map<string, string | null>();
  for (const b of old.slabs) {
    const room = b.roomId && roomBefore.get(b.roomId);
    if (room) finish.set(`${room}:${b.kind}`, b.materialId);
  }

  const scene: SceneDocument = {
    ...next,
    metadata: { ...next.metadata, displayUnits: old.metadata.displayUnits },
    materials: [...known.values()], textures: old.textures, meshes: old.meshes,
    lights: old.lights.map((l) => ({ ...l, position: l.position && move3(l.position, map) })),
    walls: next.walls.map((w) => {
      const was = oldWalls.get(w.id);
      return was ? { ...w, materials: was.materials, height: byUser(was.height, w.height) } : w;
    }),
    openings: next.openings.map((o) => {
      const was = oldOpenings.get(o.id);
      return was && was.kind === o.kind ? { ...o, height: byUser(was.height, o.height), sillHeight: byUser(was.sillHeight, o.sillHeight) } : o;
    }),
    slabs: next.slabs.map((b) => {
      const key = `${b.roomId}:${b.kind}`;
      return finish.has(key) ? { ...b, materialId: finish.get(key)! } : b;
    }),
    objects: [],
  };
  // Through the engine, so every object gets its new room and the result is checked.
  const ops = old.objects.map((o) => ({
    op: 'ADD_OBJECT' as const,
    object: { ...o, levelId: levels.has(o.levelId) ? o.levelId : level, transform: { ...o.transform, position: move3(o.transform.position, map) } },
  }));
  for (const candidate of [scene, { ...scene, openings: next.openings, walls: next.walls.map((w) => ({ ...w, materials: oldWalls.get(w.id)?.materials ?? w.materials })) }]) {
    const r = applyOperations(candidate, ops, 'system');
    if (r.ok) return r.scene;
  }
  return next;
}

const move3 = (p: [number, number, number], map: (v: Vec2) => Vec2): [number, number, number] => {
  const [x, z] = map([p[0], p[2]]);
  return [x, p[1], z];
};

/** Positions are kept on the drawing: a new scale or a new outermost wall moves the scene's origin. */
function mapping(old: SceneDocument, next: SceneDocument): (p: Vec2) => Vec2 {
  const a = old.metadata.planOrigin, b = next.metadata.planOrigin, ka = old.metadata.planScale ?? old.calibration[0]?.metersPerPixel, kb = next.metadata.planScale ?? next.calibration[0]?.metersPerPixel;
  if (!a || !b || !ka || !kb) return (p) => p;
  const round = (v: number) => Math.round(v * 1e6) / 1e6;
  return ([x, z]) => [round((x / ka + a[0] - b[0]) * kb), round((z / ka + a[1] - b[1]) * kb)];
}
