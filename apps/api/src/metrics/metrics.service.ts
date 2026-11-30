import { Injectable } from '@nestjs/common';
import { JOB_TYPES, TERMINAL_JOB_STATUSES } from '@planform/contracts';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

/** Numbers only. Labels come from fixed sets: never ids, emails, paths with ids, or anything a user typed. */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();
  private readonly http = new Histogram({
    name: 'planform_http_request_seconds', help: 'Time to answer HTTP requests', labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30], registers: [this.registry],
  });
  private readonly errors = new Counter({ name: 'planform_errors_total', help: 'Unexpected errors', labelNames: ['source'] as const, registers: [this.registry] });
  private readonly finished = new Counter({
    name: 'planform_jobs_finished_total', help: 'Jobs that ended', labelNames: ['type', 'status', 'code'] as const, registers: [this.registry],
  });
  /** Without the reason, and present from the start: a series that appears at 1 does not count as an increase. */
  private readonly ended = new Counter({ name: 'planform_jobs_ended_total', help: 'Jobs that ended, by result', labelNames: ['type', 'status'] as const, registers: [this.registry] });
  private readonly retries = new Counter({ name: 'planform_job_retries_total', help: 'Automatic job retries', labelNames: ['type', 'reason'] as const, registers: [this.registry] });
  private readonly jobSeconds = new Histogram({
    name: 'planform_job_seconds', help: 'Time jobs spent waiting and being processed', labelNames: ['type', 'part'] as const,
    buckets: [0.5, 1, 2, 5, 10, 20, 40, 80, 160, 320, 640, 1800], registers: [this.registry],
  });
  private readonly designs = new Counter({ name: 'planform_designs_total', help: 'Design requests', labelNames: ['engine', 'outcome'] as const, registers: [this.registry] });
  private readonly logins = new Counter({ name: 'planform_logins_total', help: 'Sign-in attempts', labelNames: ['outcome'] as const, registers: [this.registry] });
  private readonly limited = new Counter({ name: 'planform_rate_limited_total', help: 'Requests refused by a rate limit', labelNames: ['rule'] as const, registers: [this.registry] });

  constructor() {
    // Present from the start, or the first one would not count as an increase.
    for (const source of ['api', 'browser'] as const) this.errors.inc({ source }, 0);
    for (const outcome of ['ok', 'refused', 'locked'] as const) this.logins.inc({ outcome }, 0);
    for (const type of JOB_TYPES) {
      for (const reason of ['worker_lost', 'failed'] as const) this.retries.inc({ type, reason }, 0);
      for (const code of ['WORKER_LOST', 'TIMEOUT', 'CRASHED', 'OUT_OF_MEMORY']) this.finished.inc({ type, status: 'FAILED', code }, 0);
      for (const status of TERMINAL_JOB_STATUSES) this.ended.inc({ type, status }, 0);
    }
    collectDefaultMetrics({ register: this.registry, prefix: 'planform_' });
  }

  request(method: string, route: string, status: number, seconds: number) {
    this.http.observe({ method, route, status: `${Math.floor(status / 100)}xx` }, seconds);
  }
  error(source: 'api' | 'browser') { this.errors.inc({ source }); }
  design(engine: string, outcome: 'proposed' | 'nothing' | 'failed' | 'applied') { this.designs.inc({ engine, outcome }); }
  login(outcome: 'ok' | 'refused' | 'locked') { this.logins.inc({ outcome }); }
  rateLimited(rule: string) { this.limited.inc({ rule }); }
  retry(type: string, reason: 'worker_lost' | 'failed') { this.retries.inc({ type, reason }); }

  jobEnded(j: { jobType: string; status: string; error: { code: string } | null; createdAt: Date; startedAt: Date | null; completedAt: Date | null }) {
    this.ended.inc({ type: j.jobType, status: j.status });
    this.finished.inc({ type: j.jobType, status: j.status, code: j.status === 'FAILED' ? (j.error?.code ?? 'UNKNOWN') : '' });
    if (j.status !== 'COMPLETED' || !j.startedAt || !j.completedAt) return;
    this.jobSeconds.observe({ type: j.jobType, part: 'processing' }, Math.max(0, (j.completedAt.getTime() - j.startedAt.getTime()) / 1000));
  }
  jobStarted(type: string, queuedAt: Date) {
    this.jobSeconds.observe({ type, part: 'waiting' }, Math.max(0, (Date.now() - queuedAt.getTime()) / 1000));
  }
  gauge<L extends string>(name: string, help: string, labelNames: L[] = []) {
    return new Gauge<L>({ name, help, labelNames, registers: [this.registry] });
  }
}
