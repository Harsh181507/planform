import { z } from 'zod';
import { light, material, opening, room, sceneObject, wall } from './document';
import { id, num, positive, vec3 } from './primitives';

const dims = z.strictObject({ width: positive.max(50), height: positive.max(50), depth: positive.max(50) });

export const sceneOperation = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('ADD_OBJECT'), object: sceneObject }),
  z.strictObject({ op: z.literal('REMOVE_OBJECT'), objectId: id('obj') }),
  z.strictObject({ op: z.literal('MOVE_OBJECT'), objectId: id('obj'), position: vec3 }),
  z.strictObject({ op: z.literal('ROTATE_OBJECT'), objectId: id('obj'), rotation: z.tuple([num, num, num]) }),
  z.strictObject({ op: z.literal('RESIZE_OBJECT'), objectId: id('obj'), dimensions: dims }),
  z.strictObject({
    op: z.literal('CHANGE_MATERIAL'),
    target: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('wall'), id: id('wall'), side: z.enum(['left', 'right']) }),
      z.strictObject({ kind: z.literal('slab'), id: id('slab') }),
      z.strictObject({ kind: z.literal('object'), id: id('obj'), slot: z.string().min(1).max(64) }),
    ]),
    /** Null goes back to the element's default finish. */
    materialId: id('mat').nullable(),
  }),
  z.strictObject({
    op: z.literal('CHANGE_TEXTURE'), materialId: id('mat'),
    slot: z.enum(['baseColor', 'normal', 'roughness', 'ao']), textureId: id('tex').nullable(),
  }),
  z.strictObject({ op: z.literal('ADD_MATERIAL'), material }),
  z.strictObject({
    op: z.literal('UPDATE_MATERIAL'), materialId: id('mat'),
    patch: material.pick({ name: true, baseColor: true, metalness: true, roughness: true, opacity: true, emissive: true, pattern: true }).partial(),
  }),
  z.strictObject({ op: z.literal('REMOVE_MATERIAL'), materialId: id('mat') }),
  z.strictObject({ op: z.literal('UPDATE_LIGHTING'), light }),
  z.strictObject({ op: z.literal('REMOVE_LIGHT'), lightId: id('light') }),
  /** Wall positions are not editable here: rooms and floors follow from them, so they change in the plan. */
  z.strictObject({
    op: z.literal('UPDATE_WALL'), wallId: id('wall'), thickness: wall.shape.thickness.optional(), height: wall.shape.height.optional(),
  }),
  z.strictObject({ op: z.literal('ADD_OPENING'), opening }),
  z.strictObject({
    op: z.literal('UPDATE_OPENING'), openingId: id('open'),
    patch: opening.pick({ kind: true, offset: true, width: true, height: true, sillHeight: true }).partial(),
  }),
  z.strictObject({ op: z.literal('REMOVE_OPENING'), openingId: id('open') }),
  z.strictObject({ op: z.literal('UPDATE_ROOM'), roomId: id('room'), patch: room.pick({ name: true, category: true }).partial() }),
]);
export type SceneOperation = z.infer<typeof sceneOperation>;
export type Actor = 'user' | 'design-ai' | 'system';

const STRUCTURAL: ReadonlySet<SceneOperation['op']> = new Set(['UPDATE_WALL', 'ADD_OPENING', 'UPDATE_OPENING', 'REMOVE_OPENING']);

/** Surface finishes on walls and slabs are cosmetic, so CHANGE_MATERIAL stays open to the design AI. */
export function authorizeOperation(op: SceneOperation, actor: Actor): { allowed: boolean; reason?: string } {
  if (actor === 'design-ai' && STRUCTURAL.has(op.op)) {
    return { allowed: false, reason: `${op.op} changes structure, which a redesign may not do` };
  }
  return { allowed: true };
}
