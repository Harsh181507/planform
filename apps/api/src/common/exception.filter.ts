import { ArgumentsHost, Catch, Inject, Optional, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ApiError } from '@planform/contracts';
import type { Request, Response } from 'express';
import { ErrorTracker } from '../metrics/error-tracker';
import { AppError } from './errors';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Exception');
  constructor(@Optional() @Inject(ErrorTracker) private readonly tracker?: ErrorTracker) {}

  catch(err: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Request & { id?: string }>();
    const res = host.switchToHttp().getResponse<Response>();
    const body = this.toBody(err);
    body.requestId = req.id;
    // Refusals on purpose, such as a full disk, are not errors.
    if (body.statusCode >= 500 && !(err instanceof AppError)) {
      this.log.error({ requestId: req.id, path: req.path, err: err instanceof Error ? err.stack : String(err) });
      if (!req.path.startsWith('/health')) void this.tracker?.record({ source: 'api', message: err instanceof Error ? err.message : String(err), stack: err instanceof Error ? err.stack : '', where: `${req.method} ${req.route?.path ?? 'unmatched'}`, requestId: req.id });
    }
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.status(body.statusCode).json(body);
  }

  private toBody(err: unknown): ApiError {
    if (err instanceof AppError) return { statusCode: err.getStatus(), code: err.code, message: err.message, fields: err.fields };
    if (err instanceof HttpException) {
      const status = err.getStatus();
      return { statusCode: status, code: HttpStatus[status] ?? 'ERROR', message: status >= 500 ? 'Something went wrong' : err.message };
    }
    // body-parser errors carry a 4xx status and are the client's fault.
    const status = (err as { status?: unknown })?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return { statusCode: status, code: HttpStatus[status] ?? 'BAD_REQUEST', message: 'The request could not be read' };
    }
    return { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong' };
  }
}
