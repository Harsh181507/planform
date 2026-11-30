import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { queueFor, queuePayloadSchema, QUEUES, type JobType, type QueueName, type QueuePayload } from '@planform/contracts';
import { Queue } from 'bullmq';
import { ENV, type Env } from '../config/env';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queues: Record<QueueName, Queue>;

  constructor(@Inject(ENV) env: Env) {
    const u = new URL(env.REDIS_URL);
    const connection = {
        host: u.hostname, port: Number(u.port || 6379), db: Number(u.pathname.slice(1) || 0),
        username: u.username || undefined, password: u.password ? decodeURIComponent(u.password) : undefined,
        // Fail a request quickly when Redis is down. The reconciler enqueues later.
        enableOfflineQueue: false, maxRetriesPerRequest: 1,
    };
    this.queues = Object.fromEntries(QUEUES.map((name) => {
      const q = new Queue(name, { connection });
      q.on('error', () => undefined);
      return [name, q];
    })) as Record<QueueName, Queue>;
  }

  private static id(jobId: string, attempt: number) {
    return `${jobId}-${attempt}`;
  }

  /** Adding the same attempt twice is a no-op because the id is already present. */
  async add(payload: QueuePayload) {
    queuePayloadSchema.parse(payload);
    await this.queues[queueFor(payload.jobType)].add(payload.jobType, payload, {
      jobId: QueueService.id(payload.jobId, payload.attempt), attempts: 1,
      removeOnComplete: { age: 24 * 3600, count: 1000 }, removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
    });
  }

  async state(jobType: JobType, jobId: string, attempt: number): Promise<string> {
    const job = await this.queues[queueFor(jobType)].getJob(QueueService.id(jobId, attempt));
    return job ? job.getState() : 'missing';
  }

  async depth(name: QueueName) {
    const q = this.queues[name];
    const [n, [oldest]] = await Promise.all([q.getJobCounts('waiting', 'prioritized', 'active', 'failed'), q.getWaiting(0, 0)]);
    return { waiting: (n.waiting ?? 0) + (n.prioritized ?? 0), active: n.active ?? 0, failed: n.failed ?? 0, oldestSeconds: oldest ? Math.max(0, (Date.now() - oldest.timestamp) / 1000) : 0 };
  }

  /** Only waiting entries can be removed. A running one learns of the cancellation from its next callback. */
  async removeIfWaiting(jobType: JobType, jobId: string, attempt: number) {
    const job = await this.queues[queueFor(jobType)].getJob(QueueService.id(jobId, attempt));
    await job?.remove().catch(() => undefined);
  }

  async onModuleDestroy() {
    await Promise.all(Object.values(this.queues).map((q) => q.close()));
  }
}
