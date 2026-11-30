import type { SceneDocument } from './document';
import { pointInPolygon } from './geometry';
import { checkIntegrity, type SceneIssue } from './integrity';
import { authorizeOperation, type Actor, type SceneOperation } from './operations';

export type ApplyResult =
  | { ok: true; scene: SceneDocument; /** Undoes everything, in the order to run it. */ inverse: SceneOperation[] }
  | { ok: false; index: number; issue: SceneIssue };

class Refused extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

type Keyed = { id: string };
function find<T extends Keyed>(list: readonly T[], id: string): T {
  const found = list.find((x) => x.id === id);
  if (!found) throw new Refused('not_found', `${id} does not exist`);
  return found;
}
const swap = <T extends Keyed>(list: readonly T[], next: T): T[] => list.map((x) => (x.id === next.id ? next : x));
const drop = <T extends Keyed>(list: readonly T[], id: string): T[] => list.filter((x) => x.id !== id);
function add<T extends Keyed>(list: readonly T[], item: T): T[] {
  if (list.some((x) => x.id === item.id)) throw new Refused('duplicate_id', `${item.id} already exists`);
  return [...list, item];
}
/** The old values of exactly the fields a patch changes. */
function before<T extends object, P extends Partial<T>>(from: T, patch: P): P {
  return Object.fromEntries(Object.keys(patch).map((k) => [k, from[k as keyof T]])) as P;
}
const defined = <T extends object>(patch: T): T => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as T;

const roomAt = (s: SceneDocument, levelId: string, x: number, z: number) =>
  s.rooms.find((r) => r.levelId === levelId && pointInPolygon([x, z], r.boundary))?.id ?? null;

/** All or nothing. Unchanged elements keep their identity, so a renderer rebuilds only what changed. */
export function applyOperations(scene: SceneDocument, ops: readonly SceneOperation[], actor: Actor): ApplyResult {
  let s = scene;
  const inverse: SceneOperation[] = [];
  for (const [index, op] of ops.entries()) {
    const auth = authorizeOperation(op, actor);
    if (!auth.allowed) return { ok: false, index, issue: { path: op.op, code: 'forbidden', message: auth.reason! } };
    try {
      const r = applyOne(s, op);
      s = r.scene;
      inverse.unshift(r.inverse);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return { ok: false, index, issue: { path: op.op, code: e.code, message: e.message } };
    }
  }
  const [issue] = checkIntegrity(s);
  if (issue) return { ok: false, index: ops.length - 1, issue };
  return { ok: true, scene: s, inverse };
}

function applyOne(s: SceneDocument, op: SceneOperation): { scene: SceneDocument; inverse: SceneOperation } {
  switch (op.op) {
    case 'ADD_OBJECT': {
      const o = op.object;
      const roomId = roomAt(s, o.levelId, o.transform.position[0], o.transform.position[2]);
      return { scene: { ...s, objects: add(s.objects, { ...o, roomId }) }, inverse: { op: 'REMOVE_OBJECT', objectId: o.id } };
    }
    case 'REMOVE_OBJECT': {
      const object = find(s.objects, op.objectId);
      return { scene: { ...s, objects: drop(s.objects, op.objectId) }, inverse: { op: 'ADD_OBJECT', object } };
    }
    case 'MOVE_OBJECT': {
      const o = find(s.objects, op.objectId);
      const next = { ...o, roomId: roomAt(s, o.levelId, op.position[0], op.position[2]), transform: { ...o.transform, position: op.position } };
      return { scene: { ...s, objects: swap(s.objects, next) }, inverse: { op: 'MOVE_OBJECT', objectId: o.id, position: o.transform.position } };
    }
    case 'ROTATE_OBJECT': {
      const o = find(s.objects, op.objectId);
      const next = { ...o, transform: { ...o.transform, rotation: op.rotation } };
      return { scene: { ...s, objects: swap(s.objects, next) }, inverse: { op: 'ROTATE_OBJECT', objectId: o.id, rotation: o.transform.rotation } };
    }
    case 'RESIZE_OBJECT': {
      const o = find(s.objects, op.objectId);
      const d = o.dimensions;
      const set = (value: number) => ({ value, source: 'user' as const, confidence: 1 });
      const next = { ...o, dimensions: { width: set(op.dimensions.width), height: set(op.dimensions.height), depth: set(op.dimensions.depth) } };
      return {
        scene: { ...s, objects: swap(s.objects, next) },
        inverse: { op: 'RESIZE_OBJECT', objectId: o.id, dimensions: { width: d.width.value, height: d.height.value, depth: d.depth.value } },
      };
    }
    case 'CHANGE_MATERIAL': {
      const t = op.target, undo = (materialId: string | null): SceneOperation => ({ op: 'CHANGE_MATERIAL', target: t, materialId });
      if (op.materialId !== null) find(s.materials, op.materialId);
      if (t.kind === 'wall') {
        const w = find(s.walls, t.id);
        return { scene: { ...s, walls: swap(s.walls, { ...w, materials: { ...w.materials, [t.side]: op.materialId } }) }, inverse: undo(w.materials[t.side]) };
      }
      if (t.kind === 'slab') {
        const b = find(s.slabs, t.id);
        return { scene: { ...s, slabs: swap(s.slabs, { ...b, materialId: op.materialId }) }, inverse: undo(b.materialId) };
      }
      const o = find(s.objects, t.id);
      const { [t.slot]: old, ...rest } = o.materials;
      const materials = op.materialId === null ? rest : { ...o.materials, [t.slot]: op.materialId };
      return { scene: { ...s, objects: swap(s.objects, { ...o, materials }) }, inverse: undo(old ?? null) };
    }
    case 'CHANGE_TEXTURE': {
      const m = find(s.materials, op.materialId);
      const next = { ...m, maps: { ...m.maps, [op.slot]: op.textureId } };
      return { scene: { ...s, materials: swap(s.materials, next) }, inverse: { ...op, textureId: m.maps[op.slot] } };
    }
    case 'ADD_MATERIAL':
      return { scene: { ...s, materials: add(s.materials, op.material) }, inverse: { op: 'REMOVE_MATERIAL', materialId: op.material.id } };
    case 'UPDATE_MATERIAL': {
      const m = find(s.materials, op.materialId), patch = defined(op.patch);
      return { scene: { ...s, materials: swap(s.materials, { ...m, ...patch }) }, inverse: { op: 'UPDATE_MATERIAL', materialId: m.id, patch: before(m, patch) } };
    }
    case 'REMOVE_MATERIAL': {
      // A finish still in use leaves a dangling reference, which the integrity check refuses.
      const m = find(s.materials, op.materialId);
      return { scene: { ...s, materials: drop(s.materials, m.id) }, inverse: { op: 'ADD_MATERIAL', material: m } };
    }
    case 'UPDATE_LIGHTING': {
      const old = s.lights.find((l) => l.id === op.light.id);
      return {
        scene: { ...s, lights: old ? swap(s.lights, op.light) : add(s.lights, op.light) },
        inverse: old ? { op: 'UPDATE_LIGHTING', light: old } : { op: 'REMOVE_LIGHT', lightId: op.light.id },
      };
    }
    case 'REMOVE_LIGHT': {
      const light = find(s.lights, op.lightId);
      return { scene: { ...s, lights: drop(s.lights, light.id) }, inverse: { op: 'UPDATE_LIGHTING', light } };
    }
    case 'UPDATE_WALL': {
      const w = find(s.walls, op.wallId);
      const patch = defined({ thickness: op.thickness, height: op.height }) as Partial<Pick<typeof w, 'thickness' | 'height'>>;
      return { scene: { ...s, walls: swap(s.walls, { ...w, ...patch }) }, inverse: { op: 'UPDATE_WALL', wallId: w.id, ...before(w, patch) } };
    }
    case 'ADD_OPENING':
      return { scene: { ...s, openings: add(s.openings, op.opening) }, inverse: { op: 'REMOVE_OPENING', openingId: op.opening.id } };
    case 'UPDATE_OPENING': {
      const o = find(s.openings, op.openingId), patch = defined(op.patch);
      return { scene: { ...s, openings: swap(s.openings, { ...o, ...patch }) }, inverse: { op: 'UPDATE_OPENING', openingId: o.id, patch: before(o, patch) } };
    }
    case 'REMOVE_OPENING': {
      const opening = find(s.openings, op.openingId);
      return { scene: { ...s, openings: drop(s.openings, opening.id) }, inverse: { op: 'ADD_OPENING', opening } };
    }
    case 'UPDATE_ROOM': {
      const r = find(s.rooms, op.roomId), patch = defined(op.patch);
      return { scene: { ...s, rooms: swap(s.rooms, { ...r, ...patch }) }, inverse: { op: 'UPDATE_ROOM', roomId: r.id, patch: before(r, patch) } };
    }
  }
}
