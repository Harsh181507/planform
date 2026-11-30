import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import IORedis, { type Redis } from 'ioredis';
import { ENV, type Env } from '../config/env';

export const REDIS = Symbol('REDIS');
export const REDIS_SUB = Symbol('REDIS_SUB');

const connect = (env: Env) => {
  const client = new IORedis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
  // ioredis retries on its own. Without a listener each failed attempt would crash the process.
  client.on('error', () => undefined);
  return client;
};

@Global()
@Module({
  providers: [
    { provide: REDIS, inject: [ENV], useFactory: connect },
    { provide: REDIS_SUB, inject: [ENV], useFactory: connect },
  ],
  exports: [REDIS, REDIS_SUB],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS) private readonly a: Redis, @Inject(REDIS_SUB) private readonly b: Redis) {}
  onApplicationShutdown() {
    this.a.disconnect();
    this.b.disconnect();
  }
}
