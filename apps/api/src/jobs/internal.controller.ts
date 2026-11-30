import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { jobEventSchema, type JobEvent } from '@planform/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { InternalRoute } from '../common/decorators';
import { IdPipe, ZodPipe } from '../common/pipes';
import { NoRateLimit } from '../common/rate-limit';
import { pipeline } from 'node:stream/promises';
import { InternalGuard } from './internal.guard';
import { JobsService } from './jobs.service';

const attemptQuery = z.object({ attempt: z.coerce.number().int().positive() });
const indexParam = z.coerce.number().int().min(0).max(1000);
type Attempt = z.infer<typeof attemptQuery>;

@InternalRoute() @NoRateLimit() @UseGuards(InternalGuard)
@Controller('internal/v1/jobs')
export class InternalController {
  constructor(private readonly jobs: JobsService) {}

  @Get(':id/inputs/:index')
  async input(@Param('id', IdPipe) id: string, @Param('index', new ZodPipe(indexParam)) index: number, @Query(new ZodPipe(attemptQuery)) q: Attempt, @Res() res: Response) {
    const { stream, size } = await this.jobs.openInput(id, q.attempt, index);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', size);
    await pipeline(stream, res).catch(() => undefined);
  }

  @Put(':id/outputs/:name') @HttpCode(204)
  output(@Param('id', IdPipe) id: string, @Param('name') name: string, @Query(new ZodPipe(attemptQuery)) q: Attempt, @Req() req: Request) {
    return this.jobs.acceptOutput(id, q.attempt, name, req);
  }

  @Post(':id/events') @HttpCode(200)
  event(@Param('id', IdPipe) id: string, @Body(new ZodPipe(jobEventSchema)) body: JobEvent) {
    return this.jobs.applyEvent(id, body);
  }
}
