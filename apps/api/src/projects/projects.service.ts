import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { CreateProjectInput, Page, PageQuery, ProjectDto, UpdateProjectInput } from '@planform/contracts';
import { Types, type Model } from 'mongoose';
import { Asset } from '../assets/asset.schema';
import { notFound } from '../common/errors';
import { PlanDraft } from '../plans/plan.schema';
import { ModelExport } from '../scenes/export.schema';
import { Scene } from '../scenes/scene.schema';
import { DesignProposal, DesignVersion } from '../design/design.schema';
import { SceneDraft } from '../scenes/scene-draft.schema';
import { ReconstructionJob } from '../jobs/job.schema';
import { JobsService } from '../jobs/jobs.service';
import { keys, Storage } from '../storage/storage';
import { Project, type ProjectDoc } from './project.schema';

/** Long enough for uploads that were in flight when the project was deleted to finish and be swept up. */
const PURGE_GRACE_MS = 15 * 60 * 1000;

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(Project.name) private readonly projects: Model<Project>,
    @InjectModel(Asset.name) private readonly assets: Model<Asset>,
    @InjectModel(ReconstructionJob.name) private readonly jobModel: Model<ReconstructionJob>,
    @InjectModel(PlanDraft.name) private readonly plans: Model<PlanDraft>,
    @InjectModel(Scene.name) private readonly scenes: Model<Scene>,
    @InjectModel(ModelExport.name) private readonly exports: Model<ModelExport>,
    @InjectModel(SceneDraft.name) private readonly sceneDrafts: Model<SceneDraft>,
    @InjectModel(DesignProposal.name) private readonly designProposals: Model<DesignProposal>,
    @InjectModel(DesignVersion.name) private readonly designVersions: Model<DesignVersion>,
    private readonly jobs: JobsService,
    private readonly storage: Storage,
  ) {}

  /** The only way other services obtain a project. Ownership is part of the query. */
  async owned(userId: string, projectId: string): Promise<ProjectDoc> {
    const p = await this.projects.findOne({ _id: projectId, userId, deletedAt: null });
    if (!p) throw notFound('Project');
    return p as ProjectDoc;
  }

  async create(userId: string, input: CreateProjectInput): Promise<ProjectDto> {
    const p = (await this.projects.create({ ...input, userId })) as ProjectDoc;
    return (await this.toDtos([p]))[0]!;
  }

  async list(userId: string, { page, pageSize, q }: PageQuery): Promise<Page<ProjectDto>> {
    const filter: Record<string, unknown> = { userId, deletedAt: null };
    if (q) filter.projectName = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const [docs, total] = await Promise.all([
      this.projects.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize),
      this.projects.countDocuments(filter),
    ]);
    return { items: await this.toDtos(docs as ProjectDoc[]), page, pageSize, total };
  }

  async get(userId: string, id: string): Promise<ProjectDto> {
    return (await this.toDtos([await this.owned(userId, id)]))[0]!;
  }

  async update(userId: string, id: string, input: UpdateProjectInput): Promise<ProjectDto> {
    const p = await this.projects.findOneAndUpdate({ _id: id, userId, deletedAt: null }, { $set: input }, { new: true });
    if (!p) throw notFound('Project');
    return (await this.toDtos([p as ProjectDoc]))[0]!;
  }

  async remove(userId: string, id: string) {
    const r = await this.projects.updateOne({ _id: id, userId, deletedAt: null }, { $set: { deletedAt: new Date() } });
    if (!r.matchedCount) throw notFound('Project');
    await this.purge(id);
  }

  /** Marked together first, so a crash half way leaves the rest to the reconciler. */
  async removeAllOf(userId: string) {
    await this.projects.updateMany({ userId, deletedAt: null }, { $set: { deletedAt: new Date() } });
    for (const p of await this.projects.find({ userId }).select('_id')) await this.purge(p.id);
  }

  async touch(id: string) {
    await this.projects.updateOne({ _id: id }, { $set: { updatedAt: new Date() } });
  }

  private async purge(id: string) {
    await this.jobs.cancelAllFor({ projectId: id });
    await this.assets.deleteMany({ projectId: id });
    const all = { projectId: id };
    await Promise.all([
      this.jobModel.deleteMany(all), this.plans.deleteMany(all), this.scenes.deleteMany(all), this.exports.deleteMany(all),
      this.sceneDrafts.deleteMany(all), this.designProposals.deleteMany(all), this.designVersions.deleteMany(all),
    ]);
    await this.storage.remove(keys.project(id));
  }

  async purgeDeleted(now = Date.now()) {
    const gone = await this.projects.find({ deletedAt: { $ne: null } }).limit(50);
    for (const p of gone) {
      await this.purge(p.id);
      if (p.deletedAt!.getTime() < now - PURGE_GRACE_MS) await this.projects.deleteOne({ _id: p._id });
    }
  }

  private async toDtos(docs: ProjectDoc[]): Promise<ProjectDto[]> {
    const rows = await this.assets.aggregate<{ _id: Types.ObjectId; count: number; covers: (Types.ObjectId | null)[] }>([
      { $match: { projectId: { $in: docs.map((d) => d._id) } } },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: '$projectId', count: { $sum: 1 },
          covers: { $push: { $cond: ['$hasPreview', '$_id', null] } },
        },
      },
    ]);
    const by = new Map(rows.map((r) => [r._id.toString(), r]));
    return docs.map((d) => {
      const r = by.get(d.id);
      return {
        id: d.id, projectName: d.projectName, projectType: d.projectType, sourceType: d.sourceType, status: d.status,
        activeSceneVersion: d.activeSceneVersion, assetCount: r?.count ?? 0,
        coverAssetId: r?.covers.find((c) => c)?.toString() ?? null,
        createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
      };
    });
  }
}
