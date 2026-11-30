import { sceneOperation, type SceneDocument } from '@planform/scene-schema';
import { z } from 'zod';

export const MAX_OPERATIONS = 200;
export const patchSceneSchema = z.strictObject({
  revision: z.number().int().positive(), operations: z.array(sceneOperation).min(1).max(MAX_OPERATIONS),
});
export type PatchSceneInput = z.infer<typeof patchSceneSchema>;

export const saveVersionSchema = z.strictObject({ revision: z.number().int().positive(), name: z.string().trim().min(1).max(80).optional() });
export type SaveVersionInput = z.infer<typeof saveVersionSchema>;

/** The copy being edited. Versions never change, so unsaved work lives here. */
export interface WorkingSceneDto { version: number; revision: number; dirty: boolean; scene: SceneDocument }
export interface SceneRevisionDto { version: number; revision: number; dirty: boolean }
