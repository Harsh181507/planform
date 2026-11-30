import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis.module';
import { ENV, type Env } from '../config/env';
import { ProjectsService } from '../projects/projects.service';
import { Storage } from '../storage/storage';
import { JobsService } from './jobs.service';

const TEMP_MAX_AGE_MS = 6 * 3600 * 1000;

@Injectable()
export class ReconcilerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Reconciler');
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly jobs: JobsService, private readonly projects: ProjectsService, private readonly storage: Storage,
    @Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    const every = this.env.RECONCILE_INTERVAL_MS;
    if (every > 0) this.timer = setInterval(() => void this.tick(every), every);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async tick(every: number) {
    try {
      // One API instance per interval. Every step is also safe to run twice.
      if (!(await this.redis.set('lock:reconcile', '1', 'PX', Math.max(1000, every - 500), 'NX'))) return;
      await this.jobs.reconcile();
      await this.projects.purgeDeleted();
      await this.storage.cleanTemp(TEMP_MAX_AGE_MS);
    } catch (e) {
      this.log.error(`pass failed: ${e instanceof Error ? e.message : e}`);
    }
  }
}
