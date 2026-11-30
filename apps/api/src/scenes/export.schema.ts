import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { ExportDto, ModelResult } from '@planform/contracts';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'exports' })
export class ModelExport {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true, unique: true }) jobId!: Types.ObjectId;
  @Prop({ type: Number, required: true }) sceneVersion!: number;
  @Prop({ type: String, enum: ['glb'], default: 'glb' }) format!: 'glb';
  @Prop({ type: String, required: true, select: false }) storagePath!: string;
  @Prop({ type: Number, required: true }) fileSize!: number;
  @Prop({ type: SchemaTypes.Mixed, required: true }) stats!: ModelResult;
  createdAt!: Date;
}
export type ExportDoc = HydratedDocument<ModelExport>;
export const ModelExportSchema = SchemaFactory.createForClass(ModelExport);
ModelExportSchema.index({ projectId: 1, sceneVersion: -1 });

export const toExportDto = (e: ExportDoc): ExportDto => ({
  id: e.id, sceneVersion: e.sceneVersion, format: e.format, fileSize: e.fileSize, stats: e.stats, createdAt: e.createdAt.toISOString(),
});
