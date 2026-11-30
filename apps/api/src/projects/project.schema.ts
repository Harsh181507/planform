import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  PROJECT_STATUSES, PROJECT_TYPES, SOURCE_TYPES, type ProjectStatus, type ProjectType, type SourceType,
} from '@planform/contracts';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

@Schema({ timestamps: true, collection: 'projects' })
export class Project {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: String, required: true }) projectName!: string;
  @Prop({ type: String, enum: PROJECT_TYPES, required: true }) projectType!: ProjectType;
  @Prop({ type: String, enum: SOURCE_TYPES, required: true }) sourceType!: SourceType;
  @Prop({ type: String, enum: PROJECT_STATUSES, default: 'DRAFT' }) status!: ProjectStatus;
  @Prop({ type: Number, default: null }) activeSceneVersion!: number | null;
  @Prop({ type: Date, default: null }) deletedAt!: Date | null;
  createdAt!: Date;
  updatedAt!: Date;
}
export type ProjectDoc = HydratedDocument<Project>;
export const ProjectSchema = SchemaFactory.createForClass(Project);
ProjectSchema.index({ userId: 1, deletedAt: 1, updatedAt: -1, _id: -1 });
