import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { unauthorized } from '../common/errors';
import { ENV, type Env } from '../config/env';

const digest = (s: string) => createHash('sha256').update(s).digest();

@Injectable()
export class InternalGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}
  canActivate(ctx: ExecutionContext): boolean {
    const header = ctx.switchToHttp().getRequest<Request>().headers.authorization ?? '';
    // Hashing first gives equal lengths, which timingSafeEqual requires.
    if (!timingSafeEqual(digest(header), digest(`Bearer ${this.env.INTERNAL_API_TOKEN}`))) throw unauthorized();
    return true;
  }
}
