import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { SceneDocument } from '@planform/scene-schema';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'scenedrafts', minimize: false })
export class SceneDraft {
  @Prop({ type: SchemaTypes.ObjectId, required: true, unique: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  /** The saved version these edits started from. */
  @Prop({ type: Number, required: true }) baseVersion!: number;
  @Prop({ type: Number, required: true }) revision!: number;
  @Prop({ type: Boolean, required: true }) dirty!: boolean;
  @Prop({ type: SchemaTypes.Mixed, required: true }) sceneData!: SceneDocument;
}
export type SceneDraftDoc = HydratedDocument<SceneDraft>;
export const SceneDraftSchema = SchemaFactory.createForClass(SceneDraft);
