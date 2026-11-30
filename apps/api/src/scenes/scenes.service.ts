import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ExportDto, JobDto, PatchSceneInput, SaveVersionInput, SceneRevisionDto, SceneVersionDto, WorkingSceneDto } from '@planform/contracts';
import { carryOver } from '@planform/plan-geometry';
import type { SceneDocument } from '@planform/scene-schema';
import type { Model } from 'mongoose';
import { conflict, notFound } from '../common/errors';
import { toJobDto } from '../jobs/job.schema';
import { JobsService } from '../jobs/jobs.service';
import { Project, type ProjectDoc } from '../projects/project.schema';
import { ProjectsService } from '../projects/projects.service';
import { Storage } from '../storage/storage';
import { ModelExport, toExportDto, type ExportDoc } from './export.schema';
import { Scene, type SceneDoc } from './scene.schema';
import { SceneDraftsService, staleScene } from './scene-drafts.service';

@Injectable()
export class ScenesService {
  constructor(
    @InjectModel(Scene.name) private readonly scenes: Model<Scene>,
    @InjectModel(ModelExport.name) private readonly exports: Model<ModelExport>,
    @InjectModel(Project.name) private readonly projectModel: Model<Project>,
    private readonly projects: ProjectsService,
    private readonly drafts: SceneDraftsService,
    private readonly jobs: JobsService,
    private readonly storage: Storage,
  ) {}

  /** A plan that has not changed since the active version gives that version, with whatever was designed on it. */
  async createFromPlan(project: ProjectDoc, built: SceneDocument, planRevision: number) {
    let scene = (await this.scenes.findOne({ projectId: project._id, version: project.activeSceneVersion ?? -1, planRevision })) as SceneDoc | null;
    if (!scene) {
      const draft = await this.drafts.find(project.id);
      const last = draft ? null : await this.scenes.findOne({ projectId: project._id, version: project.activeSceneVersion ?? -1 });
      const before = draft?.sceneData ?? last?.sceneData;
      scene = await this.insert(project, before ? carryOver(before, built) : built, planRevision, 'From plan');
      await this.drafts.replace(project._id, project.userId, scene.version, scene.sceneData);
    }
    const job = await this.ensureModel(project, scene.version);
    const [dto] = await this.toDtos([scene], scene.version);
    return { scene: dto!, job };
  }

  private async insert(project: ProjectDoc, sceneData: SceneDocument, planRevision: number, name: string): Promise<SceneDoc> {
    for (let tries = 0; ; tries++) {
      const last = await this.scenes.findOne({ projectId: project._id }).sort({ version: -1 }).select('version');
      try {
        const scene = (await this.scenes.create({
          projectId: project._id, userId: project.userId, version: (last?.version ?? 0) + 1, planRevision, sceneData, name,
        })) as SceneDoc;
        await this.projectModel.updateOne({ _id: project._id }, { $set: { activeSceneVersion: scene.version, updatedAt: new Date() } });
        project.activeSceneVersion = scene.version;
        return scene;
      } catch (e) {
        // Two requests chose the same number. The unique index let one through.
        if ((e as { code?: number }).code !== 11000 || tries > 3) throw e;
      }
    }
  }

  async working(userId: string, projectId: string): Promise<WorkingSceneDto> {
    const project = await this.projects.owned(userId, projectId);
    return this.drafts.open(projectId, userId, project.activeSceneVersion);
  }

  async patch(userId: string, projectId: string, input: PatchSceneInput): Promise<SceneRevisionDto> {
    await this.projects.owned(userId, projectId);
    return this.drafts.patch(projectId, input);
  }

  async saveVersion(userId: string, projectId: string, { revision, name }: SaveVersionInput): Promise<SceneVersionDto> {
    const project = await this.projects.owned(userId, projectId);
    const draft = await this.drafts.find(projectId);
    if (!draft) throw notFound('Scene');
    if (draft.revision !== revision) throw staleScene();
    const base = (await this.scenes.findOne({ projectId, version: draft.baseVersion })) as SceneDoc | null;
    if (!draft.dirty) throw conflict('NOTHING_TO_SAVE', 'Nothing has changed since the last version');
    const scene = await this.insert(project, draft.sceneData, base?.planRevision ?? 0, name ?? 'Design');
    // If someone edited meanwhile, the version is still exactly what was asked for, and their edits stay unsaved.
    await this.drafts.markSaved(projectId, revision, scene.version);
    await this.jobs.refreshProjectStatus(projectId);
    return (await this.toDtos([scene], scene.version))[0]!;
  }

  /** A version of exactly this scene, which the working copy has at this revision. */
  async snapshot(userId: string, projectId: string, revision: number, sceneData: SceneDocument, name: string) {
    const project = await this.projects.owned(userId, projectId);
    const draft = await this.drafts.find(projectId);
    const base = (await this.scenes.findOne({ projectId, version: draft?.baseVersion ?? -1 })) as SceneDoc | null;
    const scene = await this.insert(project, sceneData, base?.planRevision ?? 0, name);
    await this.drafts.markSaved(projectId, revision, scene.version);
    await this.jobs.refreshProjectStatus(projectId);
    return { id: scene._id, version: scene.version };
  }

  async restore(userId: string, projectId: string, version: number, revision: number): Promise<WorkingSceneDto> {
    const project = await this.projects.owned(userId, projectId);
    const scene = await this.scenes.findOne({ projectId, version });
    if (!scene) throw notFound('Version');
    const d = await this.drafts.replace(project._id, project.userId, version, scene.sceneData, revision);
    await this.projectModel.updateOne({ _id: projectId }, { $set: { activeSceneVersion: version } });
    await this.jobs.refreshProjectStatus(projectId);
    return { version, revision: d.revision, dirty: false, scene: d.sceneData };
  }

  async requestExport(userId: string, projectId: string, version: number | undefined): Promise<{ job: JobDto | null; export: ExportDto | null }> {
    const project = await this.projects.owned(userId, projectId);
    const wanted = version ?? project.activeSceneVersion;
    if (!wanted || !(await this.scenes.exists({ projectId, version: wanted }))) throw notFound('Scene');
    const job = await this.ensureModel(project, wanted);
    const done = await this.exports.findOne({ projectId, sceneVersion: wanted });
    return { job, export: done ? toExportDto(done as ExportDoc) : null };
  }

  private async ensureModel(project: ProjectDoc, version: number): Promise<JobDto | null> {
    if (await this.exports.exists({ projectId: project._id, sceneVersion: version })) {
      await this.jobs.refreshProjectStatus(project.id);
      return null;
    }
    const running = await this.jobs.findActive(project.id, 'BUILD_MODEL', version);
    return toJobDto(running ?? await this.jobs.create({ projectId: project._id, userId: project.userId, sceneVersion: version, jobType: 'BUILD_MODEL' }));
  }

  async get(userId: string, projectId: string, version: number): Promise<{ version: number; scene: SceneDocument }> {
    await this.projects.owned(userId, projectId);
    const scene = await this.scenes.findOne({ projectId, version });
    if (!scene) throw notFound('Scene');
    return { version: scene.version, scene: scene.sceneData };
  }

  async versions(userId: string, projectId: string): Promise<SceneVersionDto[]> {
    const project = await this.projects.owned(userId, projectId);
    const scenes = await this.scenes.find({ projectId }).sort({ version: -1 }).limit(100);
    return this.toDtos(scenes as SceneDoc[], project.activeSceneVersion);
  }

  private async toDtos(scenes: SceneDoc[], active: number | null): Promise<SceneVersionDto[]> {
    const exports = scenes.length
      ? await this.exports.find({ projectId: scenes[0]!.projectId, sceneVersion: { $in: scenes.map((s) => s.version) } }) : [];
    const by = new Map(exports.map((e) => [e.sceneVersion, e as ExportDoc]));
    return scenes.map((s) => {
      const e = by.get(s.version), d = s.sceneData;
      return {
        version: s.version, name: s.name ?? 'From plan', createdAt: s.createdAt.toISOString(), active: s.version === active, rooms: d.rooms.length,
        walls: d.walls.length, openings: d.openings.length, objects: d.objects.length, model: e ? toExportDto(e) : null,
      };
    });
  }

  async listExports(userId: string, projectId: string): Promise<ExportDto[]> {
    await this.projects.owned(userId, projectId);
    const list = await this.exports.find({ projectId }).sort({ createdAt: -1 }).limit(100);
    return list.map((e) => toExportDto(e as ExportDoc));
  }

  async openExport(userId: string, projectId: string, exportId: string) {
    const project = await this.projects.owned(userId, projectId);
    const e = await this.exports.findOne({ _id: exportId, projectId }).select('+storagePath');
    if (!e) throw notFound('Export');
    const base = project.projectName.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'model';
    return { ...(await this.storage.open(e.storagePath)), name: `${base} v${e.sceneVersion}.glb` };
  }
}
