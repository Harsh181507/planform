import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { UserId } from '../common/decorators';
import { IdPipe } from '../common/pipes';
import { toJobDto } from './job.schema';
import { JobsService } from './jobs.service';

@Controller('api/v1/jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get(':jobId')
  async get(@UserId() userId: string, @Param('jobId', IdPipe) id: string) {
    return toJobDto(await this.jobs.get(userId, id));
  }

  @Post(':jobId/cancel') @HttpCode(200)
  cancel(@UserId() userId: string, @Param('jobId', IdPipe) id: string) {
    return this.jobs.cancel(userId, id);
  }

  @Post(':jobId/retry') @HttpCode(200)
  retry(@UserId() userId: string, @Param('jobId', IdPipe) id: string) {
    return this.jobs.retry(userId, id);
  }
}
