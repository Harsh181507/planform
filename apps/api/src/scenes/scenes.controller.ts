import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { patchSceneSchema, revisionSchema, saveVersionSchema, type PatchSceneInput, type SaveVersionInput } from '@planform/contracts';
import type { Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { encodeRfc5987 } from '../common/content-disposition';
import { UserId } from '../common/decorators';
import { IdPipe, ZodPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { ScenesService } from './scenes.service';

const versionQuery = z.object({ version: z.coerce.number().int().positive().optional() });
const versionParam = z.coerce.number().int().positive().max(1_000_000);
const exportBody = z.strictObject({ version: z.number().int().positive().optional() });
type Version = { version?: number | undefined };

@Controller('api/v1/projects/:id')
export class ScenesController {
  constructor(private readonly scenes: ScenesService) {}

  /** Without a version, the working copy. */
  @Get('scene')
  scene(@UserId() userId: string, @Param('id', IdPipe) id: string, @Query(new ZodPipe(versionQuery)) q: Version) {
    return q.version === undefined ? this.scenes.working(userId, id) : this.scenes.get(userId, id, q.version);
  }

  @Patch('scene')
  patch(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(patchSceneSchema)) body: PatchSceneInput) {
    return this.scenes.patch(userId, id, body);
  }

  @Get('versions')
  versions(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.scenes.versions(userId, id);
  }

  @Post('versions') @RateLimit({ name: 'version', limit: 120, windowSec: 600 })
  save(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(saveVersionSchema)) body: SaveVersionInput) {
    return this.scenes.saveVersion(userId, id, body);
  }

  @Post('versions/:version/restore') @HttpCode(200)
  restore(
    @UserId() userId: string, @Param('id', IdPipe) id: string, @Param('version', new ZodPipe(versionParam)) version: number,
    @Body(new ZodPipe(revisionSchema)) body: { revision: number },
  ) {
    return this.scenes.restore(userId, id, version, body.revision);
  }

  @Post('export') @HttpCode(200) @RateLimit({ name: 'export', limit: 60, windowSec: 600 })
  export(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(exportBody)) body: Version) {
    return this.scenes.requestExport(userId, id, body.version);
  }

  @Get('exports')
  exports(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.scenes.listExports(userId, id);
  }

  @Get('exports/:exportId/file')
  async file(@UserId() userId: string, @Param('id', IdPipe) id: string, @Param('exportId', IdPipe) exportId: string, @Res() res: Response) {
    const f = await this.scenes.openExport(userId, id, exportId);
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Length', f.size);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeRfc5987(f.name)}`);
    await pipeline(f.stream, res).catch(() => undefined);
  }
}
