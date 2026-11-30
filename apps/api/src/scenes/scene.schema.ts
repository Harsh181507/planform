import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { SceneDocument } from '@planform/scene-schema';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

/** Immutable once written. A change makes a new version. */
@Schema({ timestamps: { createdAt: true, updatedAt: false }, collection: 'scenes', minimize: false })
export class Scene {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: Number, required: true }) version!: number;
  @Prop({ type: Number, required: true }) planRevision!: number;
  @Prop({ type: String }) name?: string;
  @Prop({ type: SchemaTypes.Mixed, required: true }) sceneData!: SceneDocument;
  createdAt!: Date;
}
export type SceneDoc = HydratedDocument<Scene>;
export const SceneSchema = SchemaFactory.createForClass(Scene);
SceneSchema.index({ projectId: 1, version: 1 }, { unique: true });
