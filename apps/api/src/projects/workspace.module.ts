import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AccountController } from '../account/account.controller';
import { AccountService } from '../account/account.service';
import { Asset, AssetSchema } from '../assets/asset.schema';
import { AssetsController } from '../assets/assets.controller';
import { AssetsService } from '../assets/assets.service';
import { DesignController } from '../design/design.controller';
import { DesignProposal, DesignProposalSchema, DesignVersion, DesignVersionSchema } from '../design/design.schema';
import { DesignService } from '../design/design.service';
import { InterpreterService } from '../design/interpreter.service';
import { AuthModule } from '../auth/auth.module';
import { EventsService } from '../jobs/events.service';
import { InternalController } from '../jobs/internal.controller';
import { JobResultsService } from '../jobs/job-results.service';
import { JobSchema, ReconstructionJob } from '../jobs/job.schema';
import { JobsController } from '../jobs/jobs.controller';
import { JobsService } from '../jobs/jobs.service';
import { QueueService } from '../jobs/queue.service';
import { ReconcilerService } from '../jobs/reconciler.service';
import { PlanDraft, PlanDraftSchema } from '../plans/plan.schema';
import { PlansController } from '../plans/plans.controller';
import { PlansService } from '../plans/plans.service';
import { ModelExport, ModelExportSchema } from '../scenes/export.schema';
import { Scene, SceneSchema } from '../scenes/scene.schema';
import { SceneDraft, SceneDraftSchema } from '../scenes/scene-draft.schema';
import { SceneDraftsService } from '../scenes/scene-drafts.service';
import { ScenesController } from '../scenes/scenes.controller';
import { ScenesService } from '../scenes/scenes.service';
import { Project, ProjectSchema } from './project.schema';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

/** Projects, assets and jobs share one aggregate, so they share one module. Dependencies run projects > jobs, assets > both. */
@Module({
  imports: [
    AuthModule,
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Asset.name, schema: AssetSchema },
      { name: ReconstructionJob.name, schema: JobSchema },
      { name: PlanDraft.name, schema: PlanDraftSchema },
      { name: Scene.name, schema: SceneSchema },
      { name: SceneDraft.name, schema: SceneDraftSchema },
      { name: ModelExport.name, schema: ModelExportSchema },
      { name: DesignProposal.name, schema: DesignProposalSchema },
      { name: DesignVersion.name, schema: DesignVersionSchema },
    ]),
  ],
  controllers: [AccountController, ProjectsController, AssetsController, PlansController, ScenesController, DesignController, JobsController, InternalController],
  providers: [AccountService, EventsService, QueueService, JobResultsService, JobsService, ProjectsService, AssetsService, SceneDraftsService, ScenesService, InterpreterService, DesignService, PlansService, ReconcilerService],
  exports: [QueueService],
})
export class WorkspaceModule {}
