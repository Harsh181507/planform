import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { DesignAppliedDto, DesignApplyInput, DesignChoiceInput, DesignPreviewDto, DesignProposalDto, DesignRequestInput, DesignVersionDto } from '@planform/contracts';
import { catalogProblems } from '@planform/scene-geometry';
import { applyOperations, type SceneDocument, type SceneOperation } from '@planform/scene-schema';
import type { Model } from 'mongoose';
import { AppError, conflict, notFound } from '../common/errors';
import { MetricsService } from '../metrics/metrics.service';
import { ProjectsService } from '../projects/projects.service';
import type { SceneDraftDoc } from '../scenes/scene-draft.schema';
import { SceneDraftsService, staleScene } from '../scenes/scene-drafts.service';
import { ScenesService } from '../scenes/scenes.service';
import { DesignProposal, DesignVersion, toDesignDto, toProposalDto, type DesignProposalDoc, type DesignVersionDoc } from './design.schema';
import { InterpreterService } from './interpreter.service';

const stale = () => conflict('PROPOSAL_STALE', 'The scene changed after this was proposed. Ask again.');

@Injectable()
export class DesignService {
  constructor(
    @InjectModel(DesignProposal.name) private readonly proposals: Model<DesignProposal>,
    @InjectModel(DesignVersion.name) private readonly designs: Model<DesignVersion>,
    private readonly projects: ProjectsService,
    private readonly drafts: SceneDraftsService,
    private readonly scenes: ScenesService,
    private readonly interpreter: InterpreterService,
    private readonly metrics: MetricsService,
  ) {}

  async propose(userId: string, projectId: string, input: DesignRequestInput): Promise<DesignProposalDto> {
    const draft = await this.draft(userId, projectId);
    if (draft.revision !== input.revision) throw staleScene();
    if (input.roomId && !draft.sceneData.rooms.some((r) => r.id === input.roomId)) throw notFound('Room');
    const { engine, intent, planned } = await this.interpreter.propose(input.prompt, draft.sceneData, input.roomId).catch((e) => {
      this.metrics.design('unknown', 'failed');
      throw e;
    });
    // The planner is not trusted either. What it proposes is checked here as anyone's input would be.
    const variants = planned.variants.filter((v) => v.operations.length).map((v) => {
      this.check(draft.sceneData, v.operations);
      return v;
    });
    const notes = planned.variants.length && !variants.length ? planned.variants[0]!.skipped : [];
    const p = (await this.proposals.create({
      projectId, userId, revision: draft.revision, prompt: input.prompt, roomId: input.roomId, engine, intent, variants,
      refused: planned.refused, unclear: [...planned.unclear, ...notes],
    })) as DesignProposalDoc;
    this.metrics.design(engine, variants.length ? 'proposed' : 'nothing');
    return toProposalDto(p);
  }

  async preview(userId: string, projectId: string, input: DesignChoiceInput): Promise<DesignPreviewDto> {
    const draft = await this.draft(userId, projectId);
    const { proposal, operations } = await this.choice(projectId, input);
    if (proposal.revision !== draft.revision) throw stale();
    return { proposalId: proposal.id, variant: input.variant, revision: draft.revision, operations, scene: this.check(draft.sceneData, operations) };
  }

  /** Confirmed by the person. Becomes a version of its own, and the one before it stays. */
  async apply(userId: string, projectId: string, input: DesignApplyInput): Promise<DesignAppliedDto> {
    const draft = await this.draft(userId, projectId);
    const { proposal, operations } = await this.choice(projectId, input);
    if (proposal.revision !== draft.revision || draft.revision !== input.revision) throw stale();
    const scene = this.check(draft.sceneData, operations), variant = proposal.variants[input.variant]!;
    // Hand edits that were not saved yet stay reachable.
    if (draft.dirty) await this.scenes.saveVersion(userId, projectId, { revision: draft.revision, name: 'Before redesign' });
    const revision = await this.drafts.commit(projectId, draft.revision, scene);
    const saved = await this.scenes.snapshot(userId, projectId, revision, scene, proposal.prompt.slice(0, 80));
    const design = (await this.designs.create({
      projectId, userId, version: saved.version, sceneReference: saved.id, designPrompt: proposal.prompt, label: variant.label, engine: proposal.engine,
      changes: variant.changes, skipped: variant.skipped, operations,
    })) as DesignVersionDoc;
    this.metrics.design(proposal.engine, 'applied');
    const now = await this.drafts.find(projectId);
    return { version: saved.version, revision, dirty: now?.dirty ?? false, operations, design: toDesignDto(design) };
  }

  async list(userId: string, projectId: string): Promise<DesignVersionDto[]> {
    await this.projects.owned(userId, projectId);
    return ((await this.designs.find({ projectId }).sort({ version: -1 }).limit(100).select('-operations')) as DesignVersionDoc[]).map(toDesignDto);
  }

  private async draft(userId: string, projectId: string): Promise<SceneDraftDoc> {
    const project = await this.projects.owned(userId, projectId);
    await this.drafts.open(projectId, userId, project.activeSceneVersion);
    const d = await this.drafts.find(projectId);
    if (!d) throw notFound('Scene');
    return d;
  }

  private async choice(projectId: string, input: DesignChoiceInput): Promise<{ proposal: DesignProposalDoc; operations: SceneOperation[] }> {
    const proposal = (await this.proposals.findOne({ _id: input.proposalId, projectId })) as DesignProposalDoc | null;
    const variant = proposal?.variants[input.variant];
    if (!proposal || !variant) throw notFound('Proposal');
    return { proposal, operations: variant.operations };
  }

  private check(scene: SceneDocument, operations: SceneOperation[]): SceneDocument {
    const r = applyOperations(scene, operations, 'design-ai');
    const message = r.ok ? catalogProblems(r.scene)[0]?.message : r.issue.message;
    if (!r.ok || message) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'OPERATION_REJECTED', message ?? 'This proposal cannot be applied.');
    return r.scene;
  }
}
