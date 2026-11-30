import { createServer } from 'node:http';
import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ENV, type Env } from '../config/env';
import { MetricsService } from '../metrics/metrics.service';
import { HealthGauges } from './health.gauges';

/** Its own port, which Nginx does not know, so metrics cannot be reached from outside whatever the routes say. */
@Injectable()
export class MetricsServer implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/metrics') { res.writeHead(404).end(); return; }
    this.gauges.render().then(
      (text) => { res.writeHead(200, { 'content-type': this.metrics.registry.contentType }).end(text); },
      () => { res.writeHead(500).end(); },
    );
  });
  constructor(private readonly gauges: HealthGauges, private readonly metrics: MetricsService, @Inject(ENV) private readonly env: Env) {}

  onApplicationBootstrap() {
    if (!this.env.METRICS_PORT) return;
    this.server.on('error', (e) => new Logger('Metrics').error(e.message));
    this.server.listen(this.env.METRICS_PORT);
  }
  onModuleDestroy() {
    this.server.close();
  }
}
