import { CanActivate, ExecutionContext, HttpStatus, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../config/env';
import { MetricsService } from '../metrics/metrics.service';
import { AppError } from './errors';
import { REDIS } from './redis.module';

export interface RateRule { name: string; limit: number; windowSec: number }
const KEY = 'rate-limit';
export const RateLimit = (rule: RateRule) => SetMetadata(KEY, rule);
export const NoRateLimit = () => SetMetadata(KEY, null);

const DEFAULT: RateRule = { name: 'all', limit: 600, windowSec: 60 };

/** Fixed window. Increment and expiry run together so a key can never be left without a TTL. */
export async function hit(redis: Redis, key: string, windowSec: number): Promise<number> {
  const r = await redis.eval(
    "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n", 1, key, windowSec,
  );
  return Number(r);
}

export const tooMany = (seconds: number) =>
  new AppError(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(seconds / 60)} min.`);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, @Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env, private readonly metrics: MetricsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<RateRule | null | undefined>(KEY, [ctx.getHandler(), ctx.getClass()]);
    if (rule === null) return true;
    const { name, limit, windowSec } = rule ?? DEFAULT;
    const req = ctx.switchToHttp().getRequest<Request>();
    const n = await hit(this.redis, `rl:${name}:${req.ip}`, windowSec);
    if (n > limit * this.env.RATE_LIMIT_FACTOR) {
      this.metrics.rateLimited(name);
      ctx.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(windowSec));
      throw tooMany(windowSec);
    }
    return true;
  }
}
