import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { ProjectEvent } from '@planform/contracts';
import type { Redis } from 'ioredis';
import { filter, map, Observable, Subject } from 'rxjs';
import { REDIS, REDIS_SUB } from '../common/redis.module';

const PREFIX = 'project-events:';

/** Redis pub/sub, so a browser can be connected to a different API instance than the one a worker reports to. */
@Injectable()
export class EventsService implements OnModuleInit {
  private readonly log = new Logger('Events');
  private readonly bus = new Subject<{ projectId: string; event: ProjectEvent }>();

  constructor(@Inject(REDIS) private readonly pub: Redis, @Inject(REDIS_SUB) private readonly sub: Redis) {}

  async onModuleInit() {
    this.sub.on('pmessage', (_pattern: string, channel: string, message: string) => {
      this.bus.next({ projectId: channel.slice(PREFIX.length), event: JSON.parse(message) as ProjectEvent });
    });
    await this.sub.psubscribe(`${PREFIX}*`);
  }

  /** Best effort. Clients refetch on reconnect, so a lost event only delays the screen. */
  async publish(projectId: string, event: ProjectEvent) {
    await this.pub.publish(PREFIX + projectId, JSON.stringify(event)).catch((e) => this.log.warn(`publish failed: ${e}`));
  }

  stream(projectId: string): Observable<ProjectEvent> {
    return this.bus.pipe(filter((e) => e.projectId === projectId), map((e) => e.event));
  }
}
