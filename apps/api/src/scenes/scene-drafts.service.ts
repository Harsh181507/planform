import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { PatchSceneInput, SceneRevisionDto, WorkingSceneDto } from '@planform/contracts';
import { catalogProblems } from '@planform/scene-geometry';
import { applyOperations, type SceneDocument } from '@planform/scene-schema';
import { Types, type Model } from 'mongoose';
import { AppError, conflict, notFound } from '../common/errors';
import { Scene } from './scene.schema';
import { SceneDraft, type SceneDraftDoc } from './scene-draft.schema';

const MAX_SCENE_BYTES = 8 * 1024 * 1024;
export const staleScene = () => conflict('REVISION_CONFLICT', 'The scene was changed somewhere else. Reload it to continue.');
const revisionOf = (d: SceneDraftDoc): SceneRevisionDto => ({ version: d.baseVersion, revision: d.revision, dirty: d.dirty });

/** The working copy of each project's scene. Callers have already checked who owns the project. */
@Injectable()
export class SceneDraftsService {
  constructor(
    @InjectModel(SceneDraft.name) private readonly drafts: Model<SceneDraft>,
    @InjectModel(Scene.name) private readonly scenes: Model<Scene>,
  ) {}

  async find(projectId: string): Promise<SceneDraftDoc | null> {
    return (await this.drafts.findOne({ projectId })) as SceneDraftDoc | null;
  }

  /** Created the first time a scene is opened. */
  async open(projectId: string, userId: string, activeVersion: number | null): Promise<WorkingSceneDto> {
    let d = await this.find(projectId);
    if (!d) {
      const base = await this.scenes.findOne({ projectId, version: activeVersion ?? -1 });
      if (!base) throw notFound('Scene');
      await this.drafts.updateOne(
        { projectId }, { $setOnInsert: { userId, baseVersion: base.version, revision: 1, dirty: false, sceneData: base.sceneData } }, { upsert: true },
      ).catch((e) => {
        // Two tabs opened at once. The other one's copy is as good.
        if (e?.code !== 11000) throw e;
      });
      d = (await this.find(projectId))!;
    }
    return { ...revisionOf(d), scene: d.sceneData };
  }

  async patch(projectId: string, input: PatchSceneInput): Promise<SceneRevisionDto> {
    const d = await this.find(projectId);
    if (!d) throw notFound('Scene');
    if (d.revision !== input.revision) throw staleScene();
    const r = applyOperations(d.sceneData, input.operations, 'user');
    if (!r.ok) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'OPERATION_REJECTED', r.issue.message, { [`operations.${r.index}`]: r.issue.code });
    }
    const [problem] = catalogProblems(r.scene);
    if (problem) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'OPERATION_REJECTED', problem.message, { [problem.objectId]: problem.message });
    this.fits(r.scene);
    const next = (await this.drafts.findOneAndUpdate(
      { projectId, revision: input.revision }, { $set: { sceneData: r.scene, dirty: true }, $inc: { revision: 1 } }, { new: true },
    )) as SceneDraftDoc | null;
    if (!next) throw staleScene();
    return revisionOf(next);
  }

  /** Stores a scene the caller has checked. Returns the new revision. */
  async commit(projectId: string, revision: number, sceneData: SceneDocument): Promise<number> {
    this.fits(sceneData);
    const r = await this.drafts.updateOne({ projectId, revision }, { $set: { sceneData, dirty: true }, $inc: { revision: 1 } });
    if (r.matchedCount !== 1) throw staleScene();
    return revision + 1;
  }

  private fits(scene: SceneDocument): void {
    if (Buffer.byteLength(JSON.stringify(scene)) > MAX_SCENE_BYTES) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'SCENE_TOO_LARGE', 'This scene is full. Remove something first.');
    }
  }

  /** Replaces the working copy, with a newly built plan or an earlier version. */
  async replace(projectId: Types.ObjectId, userId: Types.ObjectId, baseVersion: number, sceneData: SceneDocument, revision?: number): Promise<SceneDraftDoc> {
    const filter = revision === undefined ? { projectId } : { projectId, revision };
    const next = (await this.drafts.findOneAndUpdate(
      filter, { $set: { userId, baseVersion, sceneData, dirty: false }, $inc: { revision: 1 } }, { new: true, upsert: revision === undefined },
    )) as SceneDraftDoc | null;
    if (!next) throw staleScene();
    return next;
  }

  async markSaved(projectId: string, revision: number, baseVersion: number): Promise<boolean> {
    const r = await this.drafts.updateOne({ projectId, revision }, { $set: { dirty: false, baseVersion } });
    return r.matchedCount === 1;
  }
}
