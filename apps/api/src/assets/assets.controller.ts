import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { encodeRfc5987 } from '../common/content-disposition';
import { UserId } from '../common/decorators';
import { notFound } from '../common/errors';
import { IdPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { AssetsService } from './assets.service';

const VARIANTS = ['original', 'preview', 'thumbnail'] as const;

@Controller('api/v1/projects/:id')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post('uploads') @RateLimit({ name: 'upload', limit: 120, windowSec: 600 })
  upload(@UserId() userId: string, @Param('id', IdPipe) id: string, @Req() req: Request) {
    return this.assets.upload(userId, id, req);
  }

  @Get('assets')
  list(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.assets.list(userId, id);
  }

  @Delete('assets/:assetId') @HttpCode(204)
  remove(@UserId() userId: string, @Param('id', IdPipe) id: string, @Param('assetId', IdPipe) assetId: string) {
    return this.assets.remove(userId, id, assetId);
  }

  @Get('assets/:assetId/:variant')
  async file(
    @UserId() userId: string, @Param('id', IdPipe) id: string, @Param('assetId', IdPipe) assetId: string,
    @Param('variant') variant: string, @Res() res: Response,
  ) {
    const v = VARIANTS.find((x) => x === variant);
    if (!v) throw notFound('File');
    const f = await this.assets.open(userId, id, assetId, v);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Length', f.size);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    const disposition = f.download ? 'attachment' : 'inline';
    res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeRfc5987(f.name)}`);
    await pipeline(f.stream, res).catch(() => undefined);
  }
}
