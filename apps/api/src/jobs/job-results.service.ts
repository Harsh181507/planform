import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { DEFAULT_PLAN_SETTINGS, type JobEvent, type JobType, type PlanResult } from '@planform/contracts';
import type { Model } from 'mongoose';
import { Readable } from 'node:stream';
import { Asset } from '../assets/asset.schema';
import { badRequest, notFound } from '../common/errors';
import { PlanDraft } from '../plans/plan.schema';
import { ModelExport } from '../scenes/export.schema';
import { Scene } from '../scenes/scene.schema';
import { keys, Storage } from '../storage/storage';
import type { JobDoc } from './job.schema';

type Result = NonNullable<JobEvent['result']>;
const RESULT_KEY: Record<JobType, 'inspection' | 'plan' | 'model'> = { INGEST_ASSET: 'inspection', VECTORIZE_PLAN: 'plan', RECONSTRUCT_PHOTOS: 'plan', BUILD_MODEL: 'model' };

/** What each job type reads and what it leaves behind. Publishing twice must leave the same state as publishing once. */
@Injectable()
export class JobResultsService {
  constructor(
    @InjectModel(Asset.name) private readonly assets: Model<Asset>,
    @InjectModel(PlanDraft.name) private readonly plans: Model<PlanDraft>,
    @InjectModel(Scene.name) private readonly scenes: Model<Scene>,
    @InjectModel(ModelExport.name) private readonly exports: Model<ModelExport>,
    private readonly storage: Storage,
  ) {}

  async input(job: JobDoc, index: number): Promise<{ stream: Readable; size: number }> {
    if (job.jobType === 'BUILD_MODEL') {
      const scene = await this.scenes.findOne({ projectId: job.projectId, version: job.sceneVersion });
      if (!scene) throw notFound('Scene');
      const body = Buffer.from(JSON.stringify(scene.sceneData));
      return { stream: Readable.from(body), size: body.length };
    }
    const id = job.assetIds[index];
    const asset = id && (await this.assets.findById(id).select('+storagePath'));
    if (!asset) throw notFound('Asset');
    return this.storage.open(asset.storagePath);
  }

  checkResult(job: JobDoc, result: Result) {
    if (!(RESULT_KEY[job.jobType] in result)) throw badRequest('WRONG_RESULT', 'This job type reports a different result');
  }

  async publish(job: JobDoc, result: Result) {
    if ('inspection' in result) await this.publishInspection(job, result.inspection);
    else if ('plan' in result) await this.publishPlan(job, result.plan);
    else await this.publishModel(job, result.model);
  }

  private async moveStaged(job: JobDoc, name: string, to: string) {
    const staged = keys.staged(job.id, job.attempt, name);
    if (await this.storage.exists(staged)) await this.storage.move(staged, to);
    return this.storage.exists(to);
  }

  private async publishInspection(job: JobDoc, metadata: Asset['metadata']) {
    const p = job.projectId.toString(), a = String(job.assetId);
    await this.moveStaged(job, 'thumbnail.webp', keys.derived(p, a, 'thumbnail.webp'));
    const hasPreview = await this.moveStaged(job, 'preview.webp', keys.derived(p, a, 'preview.webp'));
    await this.assets.updateOne({ _id: a }, { $set: { status: 'READY', metadata, hasPreview, rejectionReason: null } });
  }

  private async publishPlan(job: JobDoc, r: PlanResult) {
    const p = job.projectId.toString();
    if (!(await this.moveStaged(job, 'plan.webp', keys.plan(p, job.id)))) throw badRequest('MISSING_OUTPUT', 'plan.webp was not uploaded');
    if (job.jobType === 'RECONSTRUCT_PHOTOS') {
      if (!r.photo) throw badRequest('WRONG_RESULT', 'A photo reading must describe what it saw');
      await this.moveStaged(job, 'photo.glb', keys.photoMesh(p, job.id));
    }
    const before = await this.plans.findOne({ projectId: p });
    if (before?.jobId.equals(job._id)) return;
    await this.plans.updateOne({ projectId: p }, {
      $set: {
        userId: job.userId, assetId: job.assetIds[0], jobId: job._id, imageWidth: r.imageWidth, imageHeight: r.imageHeight, mode: r.mode,
        rotationDegrees: r.rotationDegrees, warnings: r.warnings, detected: r.geometry, geometry: r.geometry,
        photo: r.photo ?? null, calibration: r.suggestedCalibration, settings: before?.settings ?? DEFAULT_PLAN_SETTINGS, labels: [],
      },
      $inc: { revision: 1 },
    }, { upsert: true });
    if (before) await this.storage.remove(keys.planDir(p, before.jobId.toString()));
  }

  private async publishModel(job: JobDoc, stats: ModelExport['stats']) {
    const path = keys.model(job.projectId.toString(), job.id);
    if (!(await this.moveStaged(job, 'model.glb', path))) throw badRequest('MISSING_OUTPUT', 'model.glb was not uploaded');
    const { stream, size } = await this.storage.open(path);
    stream.destroy();
    await this.exports.updateOne({ jobId: job._id }, {
      $setOnInsert: {
        projectId: job.projectId, userId: job.userId, sceneVersion: job.sceneVersion!, format: 'glb', storagePath: path, fileSize: size, stats,
      },
    }, { upsert: true });
  }
}
