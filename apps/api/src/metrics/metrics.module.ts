import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ClientErrorsController } from './client-errors.controller';
import { ErrorEvent, ErrorEventSchema, ErrorTracker } from './error-tracker';
import { MetricsService } from './metrics.service';

@Global()
@Module({
  imports: [MongooseModule.forFeature([{ name: ErrorEvent.name, schema: ErrorEventSchema }])],
  controllers: [ClientErrorsController],
  providers: [MetricsService, ErrorTracker],
  exports: [MetricsService, ErrorTracker],
})
export class MetricsModule {}
