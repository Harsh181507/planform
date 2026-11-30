import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { MetricsService } from '../metrics/metrics.service';
import type { NextFunction, Request, Response } from 'express';

const log = new Logger('HTTP');

export const requestContext = (metrics: MetricsService) => (req: Request & { id?: string }, res: Response, next: NextFunction) => {
  req.id = randomUUID();
  res.setHeader('x-request-id', req.id);
  const start = process.hrtime.bigint();
  res.on('close', () => {
    if (req.path.startsWith('/health')) return;
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    // The template, such as /projects/:id. Event streams stay open by design and say nothing about speed.
    const route = typeof req.route?.path === 'string' ? (req.route.path as string) : 'unmatched';
    if (!route.endsWith('/events')) metrics.request(req.method, route, res.statusCode, ms / 1000);
    // Path without the query string. Bodies and cookies are never logged.
    log.log({ requestId: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms) });
  });
  next();
};
