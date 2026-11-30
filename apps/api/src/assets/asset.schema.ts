import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ASSET_STATUSES, type AssetDto, type AssetStatus, type Inspection } from '@planform/contracts';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

@Schema({ timestamps: { createdAt: true, updatedAt: true }, collection: 'assets' })
export class Asset {
  @Prop({ type: SchemaTypes.ObjectId, required: true }) projectId!: Types.ObjectId;
  @Prop({ type: SchemaTypes.ObjectId, required: true }) userId!: Types.ObjectId;
  @Prop({ type: String, enum: ['ORIGINAL'], default: 'ORIGINAL' }) assetType!: 'ORIGINAL';
  @Prop({ type: String, required: true, select: false }) storagePath!: string;
  @Prop({ type: String, required: true }) originalName!: string;
  @Prop({ type: Number, required: true }) fileSize!: number;
  @Prop({ type: String, required: true }) mimeType!: string;
  @Prop({ type: String, required: true }) sha256!: string;
  @Prop({ type: String, enum: ASSET_STATUSES, default: 'PENDING_INSPECTION' }) status!: AssetStatus;
  @Prop({ type: String, default: null }) rejectionReason!: string | null;
  @Prop({ type: Boolean, default: false }) hasPreview!: boolean;
  @Prop({ type: SchemaTypes.Mixed, default: null }) metadata!: Inspection | null;
  createdAt!: Date;
}
export type AssetDoc = HydratedDocument<Asset>;
export const AssetSchema = SchemaFactory.createForClass(Asset);
AssetSchema.index({ projectId: 1, createdAt: 1 });
AssetSchema.index({ projectId: 1, sha256: 1 }, { unique: true });
AssetSchema.index({ userId: 1 });

export const toAssetDto = (a: AssetDoc): AssetDto => ({
  id: a.id, projectId: a.projectId.toString(), originalName: a.originalName, fileSize: a.fileSize, mimeType: a.mimeType,
  status: a.status, rejectionReason: a.rejectionReason, inspection: a.metadata, hasPreview: a.hasPreview,
  createdAt: a.createdAt.toISOString(),
});
