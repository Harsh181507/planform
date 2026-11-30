import { resolve } from 'node:path';
import { z } from 'zod';

const MB = 1024 * 1024;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4100),
  MONGO_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  STORAGE_ROOT: z.string().min(1).transform((p) => resolve(p)),
  INTERNAL_API_TOKEN: z.string().min(32, 'must be at least 32 characters'),
  /** Comma-separated browser origins allowed to make state-changing requests. */
  WEB_ORIGINS: z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
  COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  /** Reverse-proxy hops in front of the API. Client IPs come from here, so it must match the deployment. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  RECON_API_URL: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().positive().max(500).default(50),
  MAX_USER_STORAGE_MB: z.coerce.number().positive().default(2048),
  MAX_ASSETS_PER_PROJECT: z.coerce.number().int().positive().default(200),
  JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  PHOTO_JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(1_800_000),
  JOB_MAX_RETRIES: z.coerce.number().int().min(0).default(2),
  JOB_HEARTBEAT_STALE_MS: z.coerce.number().int().positive().default(60_000),
  /** An OpenAI-compatible server on your own machines, ending in /v1. Without it, requests are read by built-in rules. */
  DESIGN_LLM_URL: z.url({ protocol: /^https?$/ }).optional(),
  DESIGN_LLM_MODEL: z.string().min(1).max(120).default('default'),
  DESIGN_LLM_KEY: z.string().min(1).optional(),
  DESIGN_LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(120_000).default(20_000),
  /** Uploads and results are refused below this, so the database never meets a full disk. */
  MIN_FREE_DISK_MB: z.coerce.number().min(0).default(1024),
  /** 0 is off. Not published and not known to Nginx. */
  METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(0),
  /** Multiplies every rate limit. Only for load tests on a stack nobody else can reach. */
  RATE_LIMIT_FACTOR: z.coerce.number().min(1).max(10_000).default(1),
  RECONCILE_INTERVAL_MS: z.coerce.number().int().min(0).default(15_000),
});

export type Env = ReturnType<typeof loadEnv>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env) {
  // Compose passes unset optional variables as empty strings.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    // Names and reasons only. Values may be secrets.
    const detail = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${detail}`);
  }
  const e = parsed.data;
  return { ...e, maxUploadBytes: e.MAX_UPLOAD_MB * MB, maxUserBytes: e.MAX_USER_STORAGE_MB * MB };
}

export const ENV = Symbol('ENV');
