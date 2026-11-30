import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ACCEPTED_BY_SOURCE, FILE_KINDS, type AssetDto, type UploadDto } from '@planform/contracts';
import type { Request } from 'express';
import { Types, type Model } from 'mongoose';
import { AppError, conflict, notFound } from '../common/errors';
import { ENV, type Env } from '../config/env';
import { toJobDto } from '../jobs/job.schema';
import { JobsService } from '../jobs/jobs.service';
import { ProjectsService } from '../projects/projects.service';
import { keys, Storage } from '../storage/storage';
import { Asset, toAssetDto, type AssetDoc } from './asset.schema';
import { detectType } from './signature';
import { receiveFile } from './upload';

@Injectable()
export class AssetsService {
  constructor(
    @InjectModel(Asset.name) private readonly assets: Model<Asset>,
    private readonly projects: ProjectsService,
    private readonly jobs: JobsService,
    private readonly storage: Storage,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async upload(userId: string, projectId: string, req: Request): Promise<UploadDto> {
    const project = await this.projects.owned(userId, projectId);
    await this.checkQuota(userId, projectId);
    await this.checkDisk();
    const { name, temp } = await receiveFile(req, this.storage, this.env.maxUploadBytes);
    let committed: string | null = null;
    try {
      const type = detectType(temp.head);
      if (type.mime === null) throw new AppError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'UNSUPPORTED_FILE', type.reason);
      const accepted = ACCEPTED_BY_SOURCE[project.sourceType];
      if (!accepted.includes(type.mime)) {
        const list = accepted.map((m) => FILE_KINDS[m].label).join(', ');
        throw new AppError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'UNSUPPORTED_FILE', `This project accepts ${list}.`);
      }
      const duplicate = () => conflict('DUPLICATE_FILE', 'This file is already in the project');
      if (await this.assets.exists({ projectId, sha256: temp.sha256 })) throw duplicate();

      const _id = new Types.ObjectId();
      const storagePath = keys.original(projectId, _id.toString(), FILE_KINDS[type.mime].ext);
      await this.storage.commit(temp, storagePath);
      committed = keys.asset(projectId, _id.toString());
      const asset = (await this.assets
        .create({
          _id, projectId, userId, storagePath, originalName: name, fileSize: temp.size, mimeType: type.mime, sha256: temp.sha256,
        })
        .catch((e) => {
          throw e?.code === 11000 ? duplicate() : e;
        })) as AssetDoc;
      committed = null;
      const job = await this.jobs.createIngest(asset);
      await this.projects.touch(projectId);
      return { asset: toAssetDto(asset), job: toJobDto(job) };
    } finally {
      await this.storage.discardTemp(temp);
      if (committed) await this.storage.remove(committed);
    }
  }

  async list(userId: string, projectId: string): Promise<AssetDto[]> {
    await this.projects.owned(userId, projectId);
    const items = await this.assets.find({ projectId }).sort({ createdAt: 1 }).limit(this.env.MAX_ASSETS_PER_PROJECT);
    return items.map((a) => toAssetDto(a as AssetDoc));
  }

  async remove(userId: string, projectId: string, assetId: string) {
    await this.projects.owned(userId, projectId);
    const asset = await this.assets.findOne({ _id: assetId, projectId });
    if (!asset) throw notFound('File');
    await this.jobs.cancelAllFor({ assetId });
    await this.assets.deleteOne({ _id: assetId });
    await this.storage.remove(keys.asset(projectId, assetId));
    await this.jobs.refreshProjectStatus(projectId);
  }

  async open(userId: string, projectId: string, assetId: string, variant: 'original' | 'preview' | 'thumbnail') {
    await this.projects.owned(userId, projectId);
    const asset = await this.assets.findOne({ _id: assetId, projectId }).select('+storagePath');
    if (!asset) throw notFound('File');
    if (variant !== 'original' && !asset.hasPreview) throw notFound('Preview');
    const key = variant === 'original' ? asset.storagePath : keys.derived(projectId, assetId, `${variant}.webp`);
    const file = await this.storage.open(key);
    return {
      ...file, mimeType: variant === 'original' ? asset.mimeType : 'image/webp', name: asset.originalName, download: variant === 'original',
    };
  }

  private async checkDisk() {
    const { free } = await this.storage.space();
    if (free < this.env.MIN_FREE_DISK_MB * 1024 * 1024) throw new AppError(HttpStatus.INSUFFICIENT_STORAGE, 'SERVER_FULL', 'The server is out of space. Your files are safe. Try again later.');
  }

  private async checkQuota(userId: string, projectId: string) {
    const [count, used] = await Promise.all([
      this.assets.countDocuments({ projectId }),
      this.assets.aggregate<{ bytes: number }>([
        { $match: { userId: new Types.ObjectId(userId) } }, { $group: { _id: null, bytes: { $sum: '$fileSize' } } },
      ]),
    ]);
    if (count >= this.env.MAX_ASSETS_PER_PROJECT) throw conflict('PROJECT_FULL', 'This project has reached its file limit');
    if ((used[0]?.bytes ?? 0) >= this.env.maxUserBytes) throw conflict('STORAGE_FULL', 'Your storage is full. Delete files you no longer need.');
  }
}
