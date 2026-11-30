import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  ACTIVE_JOB_STATUSES, canTransition, isTerminal, JOB_CONTRACT_VERSION, JOB_OUTPUTS, TERMINAL_JOB_STATUSES,
  type JobDto, type JobEvent, type JobEventAck, type JobType, type ProjectStatus,
} from '@planform/contracts';
import type { Model, Types } from 'mongoose';
import type { Readable } from 'node:stream';
import { Asset, toAssetDto, type AssetDoc } from '../assets/asset.schema';
import { badRequest, conflict, notFound } from '../common/errors';
import { ENV, type Env } from '../config/env';
import { MetricsService } from '../metrics/metrics.service';
import { PlanDraft } from '../plans/plan.schema';
import { Project } from '../projects/project.schema';
import { ModelExport } from '../scenes/export.schema';
import { keys, Storage } from '../storage/storage';
import { EventsService } from './events.service';
import { JobResultsService } from './job-results.service';
import { ReconstructionJob, toJobDto, type JobDoc, type JobError } from './job.schema';
import { QueueService } from './queue.service';

const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

/** The worker is trusted to be ours, not to be right. */
const SIGNATURES: Record<string, (head: Buffer) => boolean> = {
  'image/webp': (h) => h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WEBP',
  'model/gltf-binary': (h) => h.toString('latin1', 0, 4) === 'glTF',
};

const WORKER_LOST: JobError = { code: 'WORKER_LOST', message: 'Processing stopped unexpectedly. Try again.', retryable: true };

@Injectable()
export class JobsService {
  private readonly log = new Logger('Jobs');

  constructor(
    @InjectModel(ReconstructionJob.name) private readonly jobs: Model<ReconstructionJob>,
    @InjectModel(Asset.name) private readonly assets: Model<Asset>,
    @InjectModel(Project.name) private readonly projects: Model<Project>,
    @InjectModel(PlanDraft.name) private readonly plans: Model<PlanDraft>,
    @InjectModel(ModelExport.name) private readonly exports: Model<ModelExport>,
    private readonly results: JobResultsService,
    private readonly queue: QueueService,
    private readonly events: EventsService,
    private readonly storage: Storage,
    private readonly metrics: MetricsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // Requests from users

  createIngest(asset: AssetDoc): Promise<JobDoc> {
    return this.create({ projectId: asset.projectId, userId: asset.userId, assetId: asset._id, jobType: 'INGEST_ASSET' });
  }

  async create(input: {
    projectId: Types.ObjectId; userId: Types.ObjectId; assetId?: Types.ObjectId; assetIds?: Types.ObjectId[]; sceneVersion?: number; jobType: JobType;
  }): Promise<JobDoc> {
    const job = (await this.jobs.create({ ...input, assetIds: input.assetIds ?? (input.assetId ? [input.assetId] : []) })) as JobDoc;
    await this.enqueue(job);
    await this.announce(job);
    return job;
  }

  async findActive(projectId: string, jobType: JobType, sceneVersion?: number): Promise<JobDoc | null> {
    const filter = { projectId, jobType, status: { $in: ACTIVE_JOB_STATUSES }, ...(sceneVersion ? { sceneVersion } : {}) };
    return (await this.jobs.findOne(filter)) as JobDoc | null;
  }

  async hasActive(projectId: string, jobType: JobType) {
    return (await this.findActive(projectId, jobType)) !== null;
  }

  async listForProject(projectId: string): Promise<JobDto[]> {
    const jobs = await this.jobs.find({ projectId }).sort({ createdAt: -1 }).limit(200);
    return jobs.map((j) => toJobDto(j as JobDoc));
  }

  async get(userId: string, jobId: string): Promise<JobDoc> {
    const job = await this.jobs.findOne({ _id: jobId, userId });
    if (!job) throw notFound('Job');
    return job as JobDoc;
  }

  async cancel(userId: string, jobId: string): Promise<JobDto> {
    await this.get(userId, jobId);
    const job = await this.cancelOne({ _id: jobId, userId });
    if (!job) throw conflict('JOB_FINISHED', 'This job has already finished');
    return toJobDto(job);
  }

  async retry(userId: string, jobId: string): Promise<JobDto> {
    const before = await this.get(userId, jobId);
    if (!['FAILED', 'CANCELLED'].includes(before.status)) throw conflict('NOT_RETRYABLE', 'Only failed or cancelled jobs can be retried');
    if (before.error && !before.error.retryable) throw conflict('NOT_RETRYABLE', 'Trying again would fail the same way. Upload a different file.');
    const job = await this.requeue({ _id: jobId, attempt: before.attempt, status: before.status }, 0);
    if (!job) throw conflict('NOT_RETRYABLE', 'The job changed while you were retrying it');
    return toJobDto(job);
  }

  async cancelAllFor(filter: { projectId?: string; assetId?: string }) {
    const scope = filter.assetId ? { assetIds: filter.assetId } : { projectId: filter.projectId };
    const active = await this.jobs.find({ ...scope, status: { $in: ACTIVE_JOB_STATUSES } });
    for (const j of active) await this.cancelOne({ _id: j._id });
  }

  private async cancelOne(filter: Record<string, unknown>): Promise<JobDoc | null> {
    const job = (await this.jobs.findOneAndUpdate(
      { ...filter, status: { $in: ACTIVE_JOB_STATUSES } },
      { $set: { status: 'CANCELLED', currentStage: 'Cancelled', completedAt: new Date(), error: null } },
      { new: true },
    )) as JobDoc | null;
    if (!job) return null;
    this.metrics.jobEnded(job);
    await this.queue.removeIfWaiting(job.jobType, job.id, job.attempt).catch(() => undefined);
    await this.storage.remove(keys.stagingRoot(job.id));
    await this.announce(job);
    return job;
  }

  // Calls from workers

  private async current(jobId: string, attempt: number): Promise<JobDoc> {
    const job = await this.jobs.findById(jobId);
    if (!job) throw notFound('Job');
    if (job.attempt !== attempt || isTerminal(job.status)) throw conflict('STALE_ATTEMPT', 'This attempt is no longer current');
    return job as JobDoc;
  }

  async openInput(jobId: string, attempt: number, index: number) {
    const job = await this.current(jobId, attempt);
    return this.results.input(job, index);
  }

  async acceptOutput(jobId: string, attempt: number, name: string, body: Readable) {
    const job = await this.current(jobId, attempt);
    if (!Object.hasOwn(JOB_OUTPUTS[job.jobType], name)) throw badRequest('UNKNOWN_OUTPUT', 'This job cannot produce that file');
    const temp = await this.storage.writeTemp(body, MAX_OUTPUT_BYTES);
    if (!SIGNATURES[JOB_OUTPUTS[job.jobType][name]!]!(temp.head)) {
      await this.storage.discardTemp(temp);
      throw badRequest('BAD_OUTPUT', 'Output is not the declared type');
    }
    await this.storage.commit(temp, keys.staged(jobId, attempt, name));
  }

  async applyEvent(jobId: string, e: JobEvent): Promise<JobEventAck> {
    const job = (await this.jobs.findById(jobId)) as JobDoc | null;
    if (!job || job.attempt !== e.attempt || job.status === 'CANCELLED') return { accepted: false, cancelled: true };
    if (isTerminal(job.status) || e.seq <= job.lastSeq || !canTransition(job.status, e.status)) return { accepted: false, cancelled: false };

    if (e.status === 'FAILED' && e.error?.retryable && job.retryCount < this.env.JOB_MAX_RETRIES) {
      const again = await this.requeue({ _id: jobId, attempt: e.attempt, status: { $in: ACTIVE_JOB_STATUSES } }, job.retryCount + 1);
      if (again) this.metrics.retry(job.jobType, 'failed');
      return { accepted: !!again, cancelled: false };
    }
    // Files and asset first: if the process dies here, the worker's retry of this event repeats the step safely.
    if (e.status === 'COMPLETED' && e.result) {
      this.results.checkResult(job, e.result);
      await this.results.publish(job, e.result);
    }

    const done = isTerminal(e.status);
    const updated = (await this.jobs.findOneAndUpdate(
      { _id: jobId, attempt: e.attempt, lastSeq: { $lt: e.seq }, status: { $nin: TERMINAL_JOB_STATUSES } },
      {
        $set: {
          status: e.status, progress: e.status === 'COMPLETED' ? 100 : e.progress, currentStage: e.stage, lastSeq: e.seq,
          heartbeatAt: new Date(), startedAt: job.startedAt ?? new Date(), error: e.error ?? null, ...(done ? { completedAt: new Date() } : {}),
        },
      },
      { new: true },
    )) as JobDoc | null;
    if (!updated) {
      const now = await this.jobs.findById(jobId);
      return { accepted: false, cancelled: now?.status === 'CANCELLED' };
    }
    if (!job.startedAt) this.metrics.jobStarted(job.jobType, job.queuedAt ?? job.createdAt);
    if (done) this.metrics.jobEnded(updated);
    if (done) await this.afterTerminal(updated);
    await this.announce(updated);
    return { accepted: true, cancelled: false };
  }

  private async afterTerminal(job: JobDoc) {
    await this.storage.remove(keys.stagingRoot(job.id));
    if (job.jobType === 'INGEST_ASSET' && job.status === 'FAILED' && job.error && !job.error.retryable) {
      await this.assets.updateOne({ _id: job.assetId }, { $set: { status: 'REJECTED', rejectionReason: job.error.message } });
    }
    const asset = (job.assetId ? await this.assets.findById(job.assetId) : null) as AssetDoc | null;
    if (asset) await this.events.publish(job.projectId.toString(), { type: 'asset', asset: toAssetDto(asset) });
  }

  // Shared

  private async enqueue(job: JobDoc) {
    const [assets, project] = await Promise.all([this.assets.find({ _id: { $in: job.assetIds } }), this.projects.findById(job.projectId)]);
    const mimes = job.assetIds.map((id) => assets.find((a) => a._id.equals(id))?.mimeType);
    if (mimes.includes(undefined) || !project) return;
    try {
      await this.queue.add({
        contract: JOB_CONTRACT_VERSION, jobId: job.id, attempt: job.attempt, jobType: job.jobType,
        projectId: job.projectId.toString(), inputs: job.jobType === 'BUILD_MODEL' ? [{ mimeType: 'application/json' }] : mimes.map((m) => ({ mimeType: m! })),
        sourceType: project.sourceType, timeoutMs: job.jobType === 'RECONSTRUCT_PHOTOS' ? this.env.PHOTO_JOB_TIMEOUT_MS : this.env.JOB_TIMEOUT_MS,
      });
    } catch (e) {
      // The document is already QUEUED, so the reconciler picks it up once Redis answers.
      this.log.warn(`enqueue deferred for ${job.id}: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async requeue(filter: Record<string, unknown>, retryCount: number): Promise<JobDoc | null> {
    const job = (await this.jobs.findOneAndUpdate(filter, {
      $set: {
        status: 'QUEUED', progress: 0, currentStage: 'Waiting for a worker', error: null, lastSeq: 0,
        heartbeatAt: new Date(), queuedAt: new Date(), startedAt: null, completedAt: null, retryCount,
      },
      $inc: { attempt: 1 },
    }, { new: true })) as JobDoc | null;
    if (!job) return null;
    await this.enqueue(job);
    await this.announce(job);
    return job;
  }

  private async announce(job: JobDoc) {
    await this.refreshProjectStatus(job.projectId.toString());
    await this.events.publish(job.projectId.toString(), { type: 'job', job: toJobDto(job) });
  }

  /** Derived from assets and jobs every time, so it cannot drift from them. */
  async refreshProjectStatus(projectId: string) {
    const project = await this.projects.findById(projectId).select('activeSceneVersion');
    const [active, total, ready, plan, model] = await Promise.all([
      this.jobs.countDocuments({ projectId, status: { $in: ACTIVE_JOB_STATUSES } }),
      this.assets.countDocuments({ projectId }),
      this.assets.countDocuments({ projectId, status: 'READY' }),
      this.plans.countDocuments({ projectId }),
      this.exports.countDocuments({ projectId, sceneVersion: project?.activeSceneVersion ?? -1 }),
    ]);
    const status: ProjectStatus = active ? 'PROCESSING' : ready < total ? 'NEEDS_ATTENTION'
      : model ? 'MODEL_READY' : plan ? 'PLAN_DRAFT' : total ? 'FILES_READY' : 'DRAFT';
    await this.projects.updateOne({ _id: projectId, deletedAt: null }, { $set: { status } });
  }

  /** Repairs what a crash of the API, a worker or Redis can leave behind. */
  async reconcile(now = Date.now()) {
    const stale = new Date(now - this.env.JOB_HEARTBEAT_STALE_MS);

    const waiting = await this.jobs.find({ status: 'QUEUED', heartbeatAt: { $lt: new Date(now - 10_000) } }).limit(200);
    for (const j of waiting) {
      const state = await this.queue.state(j.jobType, j.id, j.attempt);
      if (state === 'missing') await this.enqueue(j as JobDoc);
      // Consumed, but the worker never reported. Give it the usual grace before replacing it.
      else if (['failed', 'completed', 'active'].includes(state) && j.heartbeatAt < stale) await this.replaceLost(j as JobDoc);
    }

    const lost = await this.jobs
      .find({ status: { $in: ACTIVE_JOB_STATUSES.filter((s) => s !== 'QUEUED') }, heartbeatAt: { $lt: stale } }).limit(200);
    for (const j of lost) await this.replaceLost(j as JobDoc);
  }

  private async replaceLost(job: JobDoc) {
    const filter = { _id: job._id, attempt: job.attempt, status: job.status, heartbeatAt: job.heartbeatAt };
    if (job.retryCount < this.env.JOB_MAX_RETRIES) {
      if (await this.requeue(filter, job.retryCount + 1)) this.metrics.retry(job.jobType, 'worker_lost');
      return;
    }
    const failed = (await this.jobs.findOneAndUpdate(
      filter, { $set: { status: 'FAILED', error: WORKER_LOST, completedAt: new Date(), currentStage: 'Stopped' } }, { new: true },
    )) as JobDoc | null;
    if (!failed) return;
    this.metrics.jobEnded(failed);
    await this.afterTerminal(failed);
    await this.announce(failed);
  }
}
