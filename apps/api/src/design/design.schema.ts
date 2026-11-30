import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { DesignEngine, DesignProposalDto, DesignVersionDto } from '@planform/contracts';
import type { DesignIntent, Variant } from '@planform/design-engine';
import type { SceneOperation } from '@planform/scene-schema';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export const PROPOSAL_HOURS = 24;

/** What was offered. The browser only ever names one of these, so it cannot change what gets applied. */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'designproposals', minimize: false })
export class DesignProposal {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: Number, required: true }) revision!: number;
  @Prop({ type: String, required: true }) prompt!: string;
  @Prop({ type: String, default: null }) roomId!: string | null;
  @Prop({ type: String, required: true }) engine!: DesignEngine;
  @Prop({ type: SchemaTypes.Mixed, required: true }) intent!: DesignIntent;
  @Prop({ type: SchemaTypes.Mixed, required: true }) variants!: Variant[];
  @Prop({ type: [String], default: [] }) refused!: string[];
  @Prop({ type: [String], default: [] }) unclear!: string[];
  createdAt!: Date;
}
export type DesignProposalDoc = HydratedDocument<DesignProposal>;
export const DesignProposalSchema = SchemaFactory.createForClass(DesignProposal);
DesignProposalSchema.index({ createdAt: 1 }, { expireAfterSeconds: PROPOSAL_HOURS * 3600 });
DesignProposalSchema.index({ projectId: 1, createdAt: -1 });

@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'designversions', minimize: false })
export class DesignVersion {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: Number, required: true }) version!: number;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) sceneReference!: Types.ObjectId;
  @Prop({ type: String, required: true }) designPrompt!: string;
  @Prop({ type: String, required: true }) label!: string;
  @Prop({ type: String, required: true }) engine!: DesignEngine;
  @Prop({ type: [String], default: [] }) changes!: string[];
  @Prop({ type: [String], default: [] }) skipped!: string[];
  @Prop({ type: SchemaTypes.Mixed, required: true }) operations!: SceneOperation[];
  createdAt!: Date;
}
export type DesignVersionDoc = HydratedDocument<DesignVersion>;
export const DesignVersionSchema = SchemaFactory.createForClass(DesignVersion);
DesignVersionSchema.index({ projectId: 1, version: -1 }, { unique: true });

export const toProposalDto = (p: DesignProposalDoc): DesignProposalDto => ({
  id: p.id, revision: p.revision, prompt: p.prompt, roomId: p.roomId, engine: p.engine, refused: p.refused, unclear: p.unclear,
  variants: p.variants.map((v) => ({ label: v.label, changes: v.changes, skipped: v.skipped, operations: v.operations.length })),
  expiresAt: new Date(p.createdAt.getTime() + PROPOSAL_HOURS * 3600_000).toISOString(),
});
export const toDesignDto = (d: DesignVersionDoc): DesignVersionDto => ({
  id: d.id, version: d.version, prompt: d.designPrompt, label: d.label, engine: d.engine, changes: d.changes, skipped: d.skipped, createdAt: d.createdAt.toISOString(),
});
