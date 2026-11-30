import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { PlanCalibration, PlanDto, PlanGeometry, PlanPhoto, PlanResult, PlanSettings, RoomLabel } from '@planform/contracts';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

/** The editable drawing. One per project: reading the plan again replaces it. */
@Schema({ timestamps: true, collection: 'plandrafts', minimize: false })
export class PlanDraft {
  @Prop({ type: SchemaTypes.ObjectId, required: true, unique: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) assetId!: Types.ObjectId;
  /** The job that produced it, which also names the stored drawing. */
  @Prop({ type: SchemaTypes.ObjectId, required: true }) jobId!: Types.ObjectId;
  /** Increases with every change. A save must name the revision it started from. */
  @Prop({ type: Number, required: true }) revision!: number;
  @Prop({ type: Number, required: true }) imageWidth!: number;
  @Prop({ type: Number, required: true }) imageHeight!: number;
  @Prop({ type: String, required: true }) mode!: PlanResult['mode'];
  @Prop({ type: Number, required: true }) rotationDegrees!: number;
  @Prop({ type: SchemaTypes.Mixed, required: true }) warnings!: PlanResult['warnings'];
  /** What the worker found, kept untouched so edits can be undone completely and corrections can be counted. */
  @Prop({ type: SchemaTypes.Mixed, required: true }) detected!: PlanGeometry;
  @Prop({ type: SchemaTypes.Mixed, required: true }) geometry!: PlanGeometry;
  @Prop({ type: SchemaTypes.Mixed, default: null }) calibration!: PlanCalibration | null;
  @Prop({ type: SchemaTypes.Mixed, required: true }) settings!: PlanSettings;
  @Prop({ type: SchemaTypes.Mixed, default: [] }) labels!: RoomLabel[];
  @Prop({ type: SchemaTypes.Mixed, default: null }) photo!: PlanPhoto | null;
  updatedAt!: Date;
}
export type PlanDoc = HydratedDocument<PlanDraft>;
export const PlanDraftSchema = SchemaFactory.createForClass(PlanDraft);

export const toPlanDto = (p: PlanDoc): PlanDto => ({
  projectId: p.projectId.toString(), assetId: p.assetId.toString(), revision: p.revision, imageWidth: p.imageWidth, imageHeight: p.imageHeight,
  mode: p.mode, rotationDegrees: p.rotationDegrees, warnings: p.warnings, detected: p.detected, geometry: p.geometry,
  calibration: p.calibration, settings: p.settings, labels: p.labels, photo: p.photo ?? null, updatedAt: p.updatedAt.toISOString(),
});
