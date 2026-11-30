import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Redis } from 'ioredis';
import type { Connection } from 'mongoose';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/app.setup';
import { REDIS } from '../src/common/redis.module';

export const ORIGIN = 'http://localhost:3100';
export const INTERNAL = { Authorization: `Bearer ${process.env.INTERNAL_API_TOKEN}` };

/** Smallest valid 1x1 PNG, plus optional trailing bytes to vary the hash. */
export const png = (extra = '') => Buffer.concat([
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  Buffer.from(extra),
]);
export const webp = Buffer.concat([Buffer.from('RIFF\x10\0\0\0WEBPVP8 ', 'latin1'), Buffer.alloc(16)]);

export const inspection = {
  kind: 'raster', widthPx: 1, heightPx: 1, pageCount: null, sharpness: 1, contrast: 1, inkRatio: 0.1, skewDegrees: null,
  dxf: null, warnings: [],
};

export async function bootApp() {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication<NestExpressApplication>({ bodyParser: false, logger: false });
  setupApp(app);
  await app.init();
  const redis = app.get<Redis>(REDIS);
  const mongo = app.get<Connection>(getConnectionToken());
  await Promise.all(Object.values(mongo.models).map((m) => m.init()));
  return {
    app, redis, mongo,
    http: () => request(app.getHttpServer()),
    reset: async () => {
      await redis.flushdb();
      await Promise.all(Object.values(mongo.collections).map((c) => c.deleteMany({})));
    },
    storedFiles: () => listFiles(process.env.STORAGE_ROOT!),
    close: async () => {
      await redis.flushdb();
      await mongo.dropDatabase();
      await app.close();
      rmSync(process.env.STORAGE_ROOT!, { recursive: true, force: true });
    },
  };
}
export type Ctx = Awaited<ReturnType<typeof bootApp>>;

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  } catch {
    return [];
  }
}

export class Client {
  cookie = '';
  constructor(private readonly ctx: Ctx) {}

  send(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string) {
    const r = this.ctx.http()[method](`/api/v1${path}`).set('Origin', ORIGIN).set('x-planform-csrf', '1');
    return this.cookie ? r.set('Cookie', this.cookie) : r;
  }

  async register(email: string) {
    const r = await this.send('post', '/auth/register').send({ name: 'Test', email, password: 'correct horse battery' });
    this.cookie = r.headers['set-cookie']![0]!.split(';')[0]!;
    return this;
  }

  async project(sourceType = 'FLOOR_PLAN'): Promise<string> {
    const r = await this.send('post', '/projects').send({ projectName: 'Flat', projectType: 'APARTMENT', sourceType });
    return r.body.id;
  }

  upload(projectId: string, data: Buffer, filename = 'plan.png', contentType = 'image/png') {
    return this.send('post', `/projects/${projectId}/uploads`).attach('file', data, { filename, contentType });
  }
}
