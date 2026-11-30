import { Inject, Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { QUEUES } from '@planform/contracts';
import type { Redis } from 'ioredis';
import type { Connection } from 'mongoose';
import { REDIS } from '../common/redis.module';
import { ENV, type Env } from '../config/env';
import { QueueService } from '../jobs/queue.service';
import { MetricsService } from '../metrics/metrics.service';
import { Storage } from '../storage/storage';

export const WORKERS_KEY = 'planform:workers';
export const WORKER_FRESH_SEC = 30;
const STATES = ['waiting', 'active', 'failed'] as const;
const CACHE_MS = 4000;

async function within<T>(p: Promise<T>, ms = 2500): Promise<T | null> {
  let t: NodeJS.Timeout | undefined;
  const stop = new Promise<null>((r) => { t = setTimeout(() => r(null), ms); });
  return Promise.race([p.catch(() => null), stop]).finally(() => clearTimeout(t));
}

/** Read when Prometheus asks, so they are never older than the scrape. */
@Injectable()
export class HealthGauges {
  private readonly up;
  private readonly ping;
  private readonly queue;
  private readonly oldest;
  private readonly workers;
  private readonly disk;
  private readonly redisMem;
  private readonly redisMax;
  private readonly redisClients;
  private readonly mongoBytes;
  private at = 0;

  constructor(
    @InjectConnection() private readonly mongo: Connection, @Inject(REDIS) private readonly redis: Redis, private readonly queues: QueueService,
    private readonly storage: Storage, private readonly metrics: MetricsService, @Inject(ENV) _env: Env,
  ) {
    this.up = metrics.gauge('planform_dependency_up', 'Whether a dependency answers', ['name']);
    this.ping = metrics.gauge('planform_dependency_ping_seconds', 'How long a dependency takes to answer', ['name']);
    this.queue = metrics.gauge('planform_queue_jobs', 'Jobs in each queue', ['queue', 'state']);
    this.oldest = metrics.gauge('planform_queue_oldest_seconds', 'Age of the oldest waiting job', ['queue']);
    this.workers = metrics.gauge('planform_workers_online', 'Workers seen in the last 30 s', ['queue']);
    this.disk = metrics.gauge('planform_storage_bytes', 'Disk that holds uploaded files', ['part']);
    this.redisMem = metrics.gauge('planform_redis_memory_bytes', 'Memory Redis uses');
    this.redisMax = metrics.gauge('planform_redis_memory_limit_bytes', 'Memory Redis may use');
    this.redisClients = metrics.gauge('planform_redis_clients', 'Connections to Redis');
    this.mongoBytes = metrics.gauge('planform_mongo_bytes', 'Size of the database', ['part']);
  }

  async render(): Promise<string> {
    if (Date.now() - this.at > CACHE_MS) {
      this.at = Date.now();
      await Promise.all([this.mongoDb(), this.redisDb(), this.queueDepth(), this.workersOnline(), this.diskSpace()]);
    }
    return this.metrics.registry.metrics();
  }

  private async timed(name: string, fn: () => Promise<unknown>) {
    const t = process.hrtime.bigint();
    const ok = (await within(fn().then(() => true))) === true;
    this.up.set({ name }, ok ? 1 : 0);
    if (ok) this.ping.set({ name }, Number(process.hrtime.bigint() - t) / 1e9);
    return ok;
  }

  private async mongoDb() {
    if (!(await this.timed('mongo', () => this.mongo.db!.admin().ping()))) return;
    const s = await within(this.mongo.db!.stats());
    if (s) for (const part of ['dataSize', 'storageSize', 'indexSize'] as const) this.mongoBytes.set({ part }, s[part] as number);
  }

  private async redisDb() {
    if (!(await this.timed('redis', () => this.redis.ping()))) return;
    const info = await within(this.redis.info());
    const n = (k: string) => Number(new RegExp(`^${k}:(\\d+)`, 'm').exec(info ?? '')?.[1] ?? NaN);
    for (const [g, k] of [[this.redisMem, 'used_memory'], [this.redisMax, 'maxmemory'], [this.redisClients, 'connected_clients']] as const) {
      const v = n(k);
      if (Number.isFinite(v)) g.set(v);
    }
  }

  private async queueDepth() {
    for (const q of QUEUES) {
      const d = await within(this.queues.depth(q));
      // A number that cannot be read must not look like an empty queue.
      if (!d) { for (const state of STATES) this.queue.remove({ queue: q, state }); this.oldest.remove({ queue: q }); continue; }
      for (const state of STATES) this.queue.set({ queue: q, state }, d[state]);
      this.oldest.set({ queue: q }, d.oldestSeconds);
    }
  }

  private async workersOnline() {
    const names = await within(this.redis.zrangebyscore(WORKERS_KEY, Date.now() / 1000 - WORKER_FRESH_SEC, '+inf'));
    for (const q of QUEUES) {
      if (names) this.workers.set({ queue: q }, names.filter((n) => n.startsWith(`${q}@`)).length);
      else this.workers.remove({ queue: q });
    }
  }

  private async diskSpace() {
    const s = await within(this.storage.space());
    if (!s) return;
    this.disk.set({ part: 'free' }, s.free);
    this.disk.set({ part: 'total' }, s.total);
  }
}
