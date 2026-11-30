import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { INTERNAL_ROUTE, PUBLIC_ROUTE } from '../common/decorators';
import { unauthorized } from '../common/errors';
import { SessionService } from './session.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: SessionService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(INTERNAL_ROUTE, targets)) return true;
    const req = ctx.switchToHttp().getRequest<Request & { userId?: string }>();
    const token: unknown = req.cookies?.[this.sessions.cookieName];
    const userId = typeof token === 'string' ? await this.sessions.resolve(token) : null;
    if (!userId) throw unauthorized();
    req.userId = userId;
    return true;
  }
}
