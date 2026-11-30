import { CATALOG, FINISHES } from '@planform/scene-geometry';
import { z } from 'zod';

/**
 * What a request asks for. This is all a language model may produce: names from fixed lists, never coordinates,
 * ids or operations. The planner decides where things go and what is possible.
 */
export const STYLES = ['modern', 'luxury', 'minimalist', 'scandinavian', 'industrial', 'japandi', 'classic', 'bohemian'] as const;
export const PROGRAMS = ['bedroom', 'living', 'dining', 'office', 'kitchen', 'bathroom'] as const;
export const MOODS = ['warm', 'cool', 'bright', 'dim', 'daylight', 'evening'] as const;
export const SURFACES = ['walls', 'floor', 'ceiling'] as const;
export type Style = (typeof STYLES)[number];
export type Program = (typeof PROGRAMS)[number];
export type Mood = (typeof MOODS)[number];
export type Surface = (typeof SURFACES)[number];

const ids = <T extends { id: string }>(list: readonly T[]) => list.map((x) => x.id) as [string, ...string[]];
const item = z.enum(ids(CATALOG)), finish = z.enum(ids(FINISHES));
/** The words the person used for a room. Matched to the scene by the planner. Null means the chosen scope. */
const room = z.string().max(60).nullable();

export const designAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('style'), style: z.enum(STYLES), room }),
  z.strictObject({ kind: z.literal('furnish'), program: z.enum(PROGRAMS), room }),
  z.strictObject({ kind: z.literal('finish'), surface: z.enum(SURFACES), finish, room }),
  z.strictObject({ kind: z.literal('refinish'), item, finish, room }),
  z.strictObject({ kind: z.literal('add'), item, count: z.number().int().min(1).max(12), finish: finish.nullable(), room }),
  z.strictObject({ kind: z.literal('replace'), from: item, to: item, finish: finish.nullable(), room }),
  z.strictObject({ kind: z.literal('remove'), item, room }),
  z.strictObject({ kind: z.literal('light'), mood: z.enum(MOODS) }),
  z.strictObject({ kind: z.literal('wallPanels'), finish, room }),
  z.strictObject({ kind: z.literal('falseCeiling'), glow: z.boolean(), room }),
]);
export type DesignAction = z.infer<typeof designAction>;

export const designIntent = z.strictObject({
  actions: z.array(designAction).max(30),
  /** Surfaces the person asked to leave alone. */
  keep: z.array(z.enum([...SURFACES, 'furniture'])).max(4),
  /** Asked for, and not allowed in a redesign. */
  refused: z.array(z.string().max(200)).max(10),
  /** Parts that were not understood. Shown, so nothing is dropped in silence. */
  unclear: z.array(z.string().max(200)).max(10),
});
export type DesignIntent = z.infer<typeof designIntent>;
