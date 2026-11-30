import { Body, Controller, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import { revisionSchema, savePlanSchema, startReconstructionSchema, type SavePlanInput, type StartReconstructionInput } from '@planform/contracts';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { UserId } from '../common/decorators';
import { IdPipe, ZodPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { PlansService } from './plans.service';

@Controller('api/v1/projects/:id')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Post('reconstruction') @RateLimit({ name: 'reconstruct', limit: 60, windowSec: 600 })
  start(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(startReconstructionSchema)) body: StartReconstructionInput) {
    return this.plans.start(userId, id, body.assetIds);
  }

  @Get('plan')
  get(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.plans.get(userId, id);
  }

  @Put('plan')
  save(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(savePlanSchema)) body: SavePlanInput) {
    return this.plans.save(userId, id, body);
  }

  @Post('plan/reset') @HttpCode(200)
  reset(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(revisionSchema)) body: { revision: number }) {
    return this.plans.reset(userId, id, body.revision);
  }

  @Post('plan/build') @RateLimit({ name: 'build', limit: 120, windowSec: 600 })
  build(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(revisionSchema)) body: { revision: number }) {
    return this.plans.build(userId, id, body.revision);
  }

  @Get('plan/photo')
  async photo(@UserId() userId: string, @Param('id', IdPipe) id: string, @Res() res: Response) {
    const f = await this.plans.photoMesh(userId, id);
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Length', f.size);
    res.setHeader('Cache-Control', 'private, max-age=300');
    await pipeline(f.stream, res).catch(() => undefined);
  }

  @Get('plan/image')
  async image(@UserId() userId: string, @Param('id', IdPipe) id: string, @Res() res: Response) {
    const f = await this.plans.image(userId, id);
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Length', f.size);
    res.setHeader('Cache-Control', 'private, max-age=300');
    await pipeline(f.stream, res).catch(() => undefined);
  }
}
