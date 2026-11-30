import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { CapabilitiesDto } from '@planform/contracts';
import type { Redis } from 'ioredis';
import type { Connection } from 'mongoose';
import { Public } from '../common/decorators';
import { NoRateLimit } from '../common/rate-limit';
import { REDIS } from '../common/redis.module';
import { ENV, type Env } from '../config/env';
import { WORKER_FRESH_SEC, WORKERS_KEY } from './health.gauges';
import { Storage } from '../storage/storage';

const CACHE_MS = 15_000;
const ENGINES_KEY = 'planform:engines';

@Controller()
export class SystemController {
  private cache?: { at: number; value: CapabilitiesDto };

  constructor(
    @InjectConnection() private readonly mongo: Connection, @Inject(REDIS) private readonly redis: Redis,
    private readonly storage: Storage, @Inject(ENV) private readonly env: Env,
  ) {}

  @Public() @NoRateLimit() @Get('health/live')
  live() {
    return { status: 'ok' };
  }

  @Public() @NoRateLimit() @Get('health/ready')
  async ready() {
    const check = async (fn: () => Promise<unknown>) => {
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), 2000); });
      return Promise.race([fn(), limit]).then(() => 'ok', () => 'down').finally(() => clearTimeout(timer));
    };
    const [mongo, redis, storage] = await Promise.all([
      check(() => this.mongo.db!.admin().ping()), check(() => this.redis.ping()), check(() => this.storage.checkWritable()),
    ]);
    const body = { mongo, redis, storage };
    if (Object.values(body).includes('down')) throw new ServiceUnavailableException(body);
    return { status: 'ok', ...body };
  }

  /** What the reconstruction service says it can really run. Nothing is assumed on its behalf. */
  @Get('api/v1/system/capabilities')
  async capabilities(): Promise<CapabilitiesDto> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.value;
    const workersOnline = await this.redis.zcount(WORKERS_KEY, Date.now() / 1000 - WORKER_FRESH_SEC, '+inf');
    let value: CapabilitiesDto = { reachable: false, device: null, workersOnline, engines: [] };
    if (this.env.RECON_API_URL) {
      try {
        const r = await fetch(new URL('/v1/capabilities', this.env.RECON_API_URL), { signal: AbortSignal.timeout(3000) });
        if (r.ok) value = { ...value, ...((await r.json()) as Pick<CapabilitiesDto, 'device' | 'engines'>), reachable: true };
      } catch {
        // Reported as unreachable below.
      }
    }
    // Each live worker says what it can run. Together they are what this installation can do.
    const alive = await this.redis.zrangebyscore(WORKERS_KEY, Date.now() / 1000 - WORKER_FRESH_SEC, '+inf');
    const reports = alive.length ? await this.redis.hmget(ENGINES_KEY, ...alive) : [];
    for (const text of reports) {
      if (!text) continue;
      const r = JSON.parse(text) as Pick<CapabilitiesDto, 'device' | 'engines'>;
      value = {
        ...value, reachable: true, device: r.device === 'cuda' ? 'cuda' : (value.device ?? r.device),
        engines: r.engines.map((e) => value.engines.find((x) => x.name === e.name && x.available) ?? e),
      };
    }
    this.cache = { at: Date.now(), value };
    return value;
  }
}
