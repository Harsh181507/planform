import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { designApplySchema, designChoiceSchema, designRequestSchema, type DesignApplyInput, type DesignChoiceInput, type DesignRequestInput } from '@planform/contracts';
import { UserId } from '../common/decorators';
import { IdPipe, ZodPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { DesignService } from './design.service';

@Controller('api/v1/projects/:id/design')
export class DesignController {
  constructor(private readonly design: DesignService) {}

  @Get()
  list(@UserId() userId: string, @Param('id', IdPipe) id: string) {
    return this.design.list(userId, id);
  }

  @Post() @RateLimit({ name: 'design', limit: 60, windowSec: 600 })
  propose(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(designRequestSchema)) body: DesignRequestInput) {
    return this.design.propose(userId, id, body);
  }

  @Post('preview') @HttpCode(200)
  preview(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(designChoiceSchema)) body: DesignChoiceInput) {
    return this.design.preview(userId, id, body);
  }

  @Post('apply') @HttpCode(200)
  apply(@UserId() userId: string, @Param('id', IdPipe) id: string, @Body(new ZodPipe(designApplySchema)) body: DesignApplyInput) {
    return this.design.apply(userId, id, body);
  }
}
