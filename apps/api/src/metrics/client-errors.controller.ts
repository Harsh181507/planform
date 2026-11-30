import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { clientErrorSchema, type ClientErrorInput } from '@planform/contracts';
import { Public } from '../common/decorators';
import { ZodPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { ErrorTracker } from './error-tracker';

@Controller('api/v1/client-errors')
export class ClientErrorsController {
  constructor(private readonly tracker: ErrorTracker) {}

  @Public() @Post() @HttpCode(204) @RateLimit({ name: 'client-errors', limit: 20, windowSec: 600 })
  report(@Body(new ZodPipe(clientErrorSchema)) body: ClientErrorInput) {
    return this.tracker.record({ source: 'browser', message: body.message, stack: body.stack, where: body.path });
  }
}
