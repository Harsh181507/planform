import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { requestContext } from './common/request-context';
import { MetricsService } from './metrics/metrics.service';
import { ENV, type Env } from './config/env';

/** Shared by main.ts and the tests, so tests exercise the real middleware stack. */
export function setupApp(app: NestExpressApplication) {
  const env = app.get<Env>(ENV);
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(requestContext(app.get(MetricsService)));
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '2mb' } /* plans with many walls */);
  app.enableCors({ origin: env.WEB_ORIGINS, credentials: true, allowedHeaders: ['content-type', 'x-planform-csrf'] });
  app.enableShutdownHooks();
}
