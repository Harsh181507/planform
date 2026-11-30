import type { SceneDocument, SceneOperation } from '@planform/scene-schema';
import { z } from 'zod';

const objectId = z.string().regex(/^[0-9a-f]{24}$/);
const revision = z.number().int().positive();

export const designRequestSchema = z.strictObject({
  revision, prompt: z.string().trim().min(3, 'Say what you would like to change').max(600), roomId: z.string().max(80).nullable().default(null),
});
export const designChoiceSchema = z.strictObject({ proposalId: objectId, variant: z.number().int().min(0).max(5) });
export const designApplySchema = designChoiceSchema.extend({ revision });
export type DesignRequestInput = z.infer<typeof designRequestSchema>;
export type DesignChoiceInput = z.infer<typeof designChoiceSchema>;
export type DesignApplyInput = z.infer<typeof designApplySchema>;

/** `rules` is the built-in interpreter. `model` means a language model on this installation read the request. */
export type DesignEngine = 'rules' | 'model';
export interface DesignVariantDto { label: string; changes: string[]; skipped: string[]; operations: number }
export interface DesignProposalDto {
  id: string; revision: number; prompt: string; roomId: string | null; engine: DesignEngine;
  variants: DesignVariantDto[]; refused: string[]; unclear: string[]; expiresAt: string;
}
export interface DesignPreviewDto { proposalId: string; variant: number; revision: number; scene: SceneDocument; operations: SceneOperation[] }
export interface DesignAppliedDto { version: number; revision: number; dirty: boolean; operations: SceneOperation[]; design: DesignVersionDto }
export interface DesignVersionDto { id: string; version: number; prompt: string; label: string; engine: DesignEngine; changes: string[]; skipped: string[]; createdAt: string }
