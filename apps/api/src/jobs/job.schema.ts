import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { JOB_STATUSES, JOB_TYPES, type JobDto, type JobStatus, type JobType } from '@planform/contracts';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

export interface JobError { code: string; message: string; retryable: boolean }

@Schema({ timestamps: { createdAt: true, updatedAt: true }, collection: 'reconstructionjobs' })
export class ReconstructionJob {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, default: null }) assetId!: Types.ObjectId | null;
  /** Files in the order the worker fetches them. Empty when the input is a scene. */
  @Prop({ type: [SchemaTypes.ObjectId], default: [] }) assetIds!: Types.ObjectId[];
  @Prop({ type: Number, default: null }) sceneVersion!: number | null;
  @Prop({ type: String, enum: JOB_TYPES, required: true }) jobType!: JobType;
  @Prop({ type: String, enum: JOB_STATUSES, default: 'QUEUED' }) status!: JobStatus;
  @Prop({ type: Number, default: 0 }) progress!: number;
  @Prop({ type: String, default: 'Waiting for a worker' }) currentStage!: string;
  @Prop({ type: SchemaTypes.Mixed, default: null }) error!: JobError | null;
  /** Automatic retries used for the current request. A manual retry resets it. */
  @Prop({ type: Number, default: 0 }) retryCount!: number;
  /** Never reused. Anything a worker sends for an older attempt is ignored. */
  @Prop({ type: Number, default: 1 }) attempt!: number;
  @Prop({ type: Number, default: 0 }) lastSeq!: number;
  @Prop({ type: Date, default: () => new Date() }) heartbeatAt!: Date;
  /** When a worker first reported on the current attempt, and when that attempt was queued. */
  @Prop({ type: Date, default: null }) startedAt!: Date | null;
  @Prop({ type: Date, default: () => new Date() }) queuedAt!: Date;
  @Prop({ type: Date, default: null }) completedAt!: Date | null;
  createdAt!: Date;
}
export type JobDoc = HydratedDocument<ReconstructionJob>;
export const JobSchema = SchemaFactory.createForClass(ReconstructionJob);
JobSchema.index({ projectId: 1, createdAt: -1 });
JobSchema.index({ assetId: 1 });
JobSchema.index({ assetIds: 1 });
JobSchema.index({ status: 1, heartbeatAt: 1 });

export const toJobDto = (j: JobDoc): JobDto => ({
  id: j.id, projectId: j.projectId.toString(), assetId: j.assetId?.toString() ?? null, sceneVersion: j.sceneVersion, jobType: j.jobType, status: j.status,
  progress: j.progress, currentStage: j.currentStage, error: j.error, retryCount: j.retryCount,
  createdAt: j.createdAt.toISOString(), completedAt: j.completedAt?.toISOString() ?? null,
});
