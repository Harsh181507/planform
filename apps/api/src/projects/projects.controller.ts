import { Body, Controller, Delete, Get, HttpCode, MessageEvent, Param, Patch, Post, Query, Res, Sse } from '@nestjs/common';
import {
  createProjectSchema, pageQuerySchema, updateProjectSchema,
  type CreateProjectInput, type PageQuery, type UpdateProjectInput,
} from '@planform/contracts';
import type { Response } from 'express';
import { interval, map, merge, Observable, of, takeUntil, timer } from 'rxjs';
import { UserId } from '../common/decorators';
import { IdPipe, ZodPipe } from '../common/pipes';
import { EventsService } from '../jobs/events.service';
import { JobsService } from '../jobs/jobs.service';
import { ProjectsService } from './projects.service';

const HEARTBEAT_MS = 20_000;
/** The browser reconnects by itself, which repeats the session and ownership checks. */
const MAX_STREAM_MS = 15 * 60_000;

@Controller('api/v1/projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService, private readonly jobs: JobsService, private readonly events: EventsService,
  ) {}

  @Post()
  create(@UserId() userId: string, @Body(new ZodPipe(createProjectSchema)) body: CreateProjectInput) {
    return this.projects.create(userId, body);
  }

  @Get()
  list(@UserId() userId: string, @Query(new ZodPipe(pageQuerySchema)) query: PageQuery) {
    return this.projects.list(userId, query);
  }

  @Get(':id')
  get(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.projects.get(userId, id);
  }

  @Patch(':id')
  update(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(updateProjectSchema)) body: UpdateProjectInput) {
    return this.projects.update(userId, id, body);
  }

  @Delete(':id') @HttpCode(204)
  remove(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.projects.remove(userId, id);
  }

  @Get(':id/jobs')
  async listJobs(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    await this.projects.owned(userId, id);
    return this.jobs.listForProject(id);
  }

  @Sse(':id/events')
  async stream(
    @UserId() userId: string, @Param('id', IdPipe) id: string, @Res({ passthrough: true }) res: Response,
  ): Promise<Observable<MessageEvent>> {
    await this.projects.owned(userId, id);
    res.setHeader('X-Accel-Buffering', 'no');
    return merge(
      of({ type: 'ready', data: '{}' }),
      this.events.stream(id).pipe(map((e) => ({ type: 'update', data: e }))),
      interval(HEARTBEAT_MS).pipe(map(() => ({ type: 'ping', data: '{}' }))),
    ).pipe(takeUntil(timer(MAX_STREAM_MS)));
  }
}
