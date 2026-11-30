import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { INTERNAL_ROUTE } from './decorators';
import { ENV, type Env } from '../config/env';
import { forbidden } from './errors';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Browsers always send Origin on unsafe requests, and the custom header cannot be sent cross-site without a preflight. */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, @Inject(ENV) private readonly env: Env) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (SAFE.has(req.method)) return true;
    if (this.reflector.getAllAndOverride<boolean>(INTERNAL_ROUTE, [ctx.getHandler(), ctx.getClass()])) return true;
    const origin = req.headers.origin;
    if (!origin || !this.env.WEB_ORIGINS.includes(origin) || req.headers['x-planform-csrf'] !== '1') {
      throw forbidden('CSRF_REJECTED', 'This request did not come from the app');
    }
    return true;
  }
}
