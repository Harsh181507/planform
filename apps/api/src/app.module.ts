import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { CsrfGuard } from './common/csrf.guard';
import { ApiExceptionFilter } from './common/exception.filter';
import { RateLimitGuard } from './common/rate-limit';
import { RedisModule } from './common/redis.module';
import { ConfigModule } from './config/config.module';
import { ENV, type Env } from './config/env';
import { MetricsModule } from './metrics/metrics.module';
import { WorkspaceModule } from './projects/workspace.module';
import { StorageModule } from './storage/storage.module';
import { HealthGauges } from './system/health.gauges';
import { MetricsServer } from './system/metrics-server';
import { SystemController } from './system/system.controller';

@Module({
  imports: [
    ConfigModule, RedisModule, StorageModule, MetricsModule,
    MongooseModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({ uri: env.MONGO_URL, serverSelectionTimeoutMS: 5000 }),
    }),
    AuthModule, WorkspaceModule,
  ],
  controllers: [SystemController],
  providers: [
    HealthGauges, MetricsServer,
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    // Order matters: cheap refusals first, then session lookup.
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
