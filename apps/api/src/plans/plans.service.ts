import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isPhotoMode, MIN_PHOTOS, type JobDto, type PlanDto, type SavePlanInput, type SceneVersionDto } from '@planform/contracts';
import { checkPlan, planToScene } from '@planform/plan-geometry';
import { validateScene } from '@planform/scene-schema';
import type { Model } from 'mongoose';
import { Asset } from '../assets/asset.schema';
import { AppError, conflict, notFound } from '../common/errors';
import { toJobDto } from '../jobs/job.schema';
import { JobsService } from '../jobs/jobs.service';
import { ProjectsService } from '../projects/projects.service';
import { ScenesService } from '../scenes/scenes.service';
import { keys, Storage } from '../storage/storage';
import { PlanDraft, toPlanDto, type PlanDoc } from './plan.schema';

const stale = () => conflict('REVISION_CONFLICT', 'The plan was changed somewhere else. Reload it before saving.');

@Injectable()
export class PlansService {
  constructor(
    @InjectModel(PlanDraft.name) private readonly plans: Model<PlanDraft>,
    @InjectModel(Asset.name) private readonly assets: Model<Asset>,
    private readonly projects: ProjectsService,
    private readonly scenes: ScenesService,
    private readonly jobs: JobsService,
    private readonly storage: Storage,
  ) {}

  async start(userId: string, projectId: string, assetIds: string[]): Promise<JobDto> {
    const project = await this.projects.owned(userId, projectId);
    const photos = project.sourceType === 'ROOM_PHOTOS';
    if (!photos && assetIds.length !== 1) throw conflict('ONE_PLAN', 'Choose one floor plan');
    if (photos && assetIds.length > 1 && assetIds.length < MIN_PHOTOS) throw conflict('TOO_FEW_PHOTOS', `Choose one photo, or at least ${MIN_PHOTOS} overlapping ones`);
    const found = await this.assets.find({ _id: { $in: assetIds }, projectId });
    const assets = assetIds.map((id) => found.find((a) => a.id === id));
    if (assets.some((a) => !a)) throw notFound('File');
    if (assets.some((a) => a!.status !== 'READY')) throw conflict('FILE_NOT_READY', 'A chosen file has not passed its check');
    const jobType = photos ? 'RECONSTRUCT_PHOTOS' : 'VECTORIZE_PLAN';
    if (await this.jobs.hasActive(projectId, jobType)) throw conflict('ALREADY_RUNNING', 'This project is already being read');
    const ids = assets.map((a) => a!._id);
    return toJobDto(await this.jobs.create({ projectId: project._id, userId: project.userId, assetIds: ids, ...(photos ? {} : { assetId: ids[0]! }), jobType }));
  }

  private async owned(userId: string, projectId: string): Promise<PlanDoc> {
    await this.projects.owned(userId, projectId);
    const plan = await this.plans.findOne({ projectId });
    if (!plan) throw notFound('Plan');
    return plan as PlanDoc;
  }

  async get(userId: string, projectId: string): Promise<PlanDto> {
    return toPlanDto(await this.owned(userId, projectId));
  }

  async image(userId: string, projectId: string) {
    const plan = await this.owned(userId, projectId);
    return this.storage.open(keys.plan(projectId, plan.jobId.toString()));
  }

  async photoMesh(userId: string, projectId: string) {
    const plan = await this.owned(userId, projectId);
    const key = keys.photoMesh(projectId, plan.jobId.toString());
    if (!plan.photo || !(await this.storage.exists(key))) throw notFound('Photographed surfaces');
    return this.storage.open(key);
  }

  /** Drafts may be incomplete or wrong while they are being edited. They are checked when built. */
  async save(userId: string, projectId: string, { revision, ...input }: SavePlanInput): Promise<PlanDto> {
    await this.owned(userId, projectId);
    const plan = await this.plans.findOneAndUpdate({ projectId, revision }, { $set: input, $inc: { revision: 1 } }, { new: true });
    if (!plan) throw stale();
    return toPlanDto(plan as PlanDoc);
  }

  async reset(userId: string, projectId: string, revision: number): Promise<PlanDto> {
    const { detected } = await this.owned(userId, projectId);
    const plan = await this.plans.findOneAndUpdate({ projectId, revision }, { $set: { geometry: detected, labels: [] }, $inc: { revision: 1 } }, { new: true });
    if (!plan) throw stale();
    return toPlanDto(plan as PlanDoc);
  }

  async build(userId: string, projectId: string, revision: number): Promise<{ scene: SceneVersionDto; job: JobDto | null }> {
    const project = await this.projects.owned(userId, projectId);
    const plan = await this.owned(userId, projectId);
    if (plan.revision !== revision) throw stale();
    // Photographs have a nominal scale, and the scene says that it is approximate.
    if (!plan.calibration && !plan.photo) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'NOT_CALIBRATED', 'Set the scale first: mark two points and enter the distance between them.');
    }
    const issues = checkPlan(plan.geometry, plan.settings);
    if (issues.length) this.reject(issues.map((i) => [i.elementId ?? i.code, i.message]));
    const asset = await this.assets.findById(plan.assetId);
    const scene = planToScene({
      projectId, projectName: project.projectName, assetId: plan.assetId.toString(),
      sourceKind: isPhotoMode(plan.mode) ? (plan.mode as 'photo-single' | 'photo-multi') : asset?.mimeType === 'image/vnd.dxf' ? 'plan-cad' : 'plan-cv',
      photo: plan.photo, geometry: plan.geometry, calibration: plan.calibration,
      settings: plan.settings, labels: plan.labels, createdAt: new Date().toISOString(),
    });
    const valid = validateScene(scene);
    if (!valid.ok) return this.reject(valid.issues.map((i) => [i.path, i.message]));
    return this.scenes.createFromPlan(project, valid.scene, revision);
  }

  private reject(issues: [string, string][]): never {
    const fields = Object.fromEntries(issues.slice(0, 50));
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'PLAN_INVALID', issues[0]![1], fields);
  }
}
