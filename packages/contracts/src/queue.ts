import { z } from 'zod';
import { modelResult, planResult } from './plan';
import { JOB_STATUSES, JOB_TYPES, SOURCE_TYPES } from './enums';

/** Photo jobs need model engines and may run on another machine, so they have a queue of their own. */
export const QUEUES = ['recon', 'photo'] as const;
export type QueueName = (typeof QUEUES)[number];
export const queueFor = (t: (typeof JOB_TYPES)[number]): QueueName => (t === 'RECONSTRUCT_PHOTOS' ? 'photo' : 'recon');
export const JOB_CONTRACT_VERSION = 3;
export const MAX_JOB_INPUTS = 40;

export const queuePayloadSchema = z.strictObject({
  contract: z.literal(JOB_CONTRACT_VERSION),
  jobId: z.string(),
  attempt: z.number().int().positive(),
  jobType: z.enum(JOB_TYPES),
  projectId: z.string(),
  /** One per file. Fetched by position. */
  inputs: z.array(z.strictObject({ mimeType: z.string() })).min(1).max(MAX_JOB_INPUTS),
  /** Plan checks such as skew make no sense on photos. */
  sourceType: z.enum(SOURCE_TYPES),
  timeoutMs: z.number().int().positive(),
});
export type QueuePayload = z.infer<typeof queuePayloadSchema>;

/** File names a worker may upload, per job type, with the type the API will serve them as. */
export const JOB_OUTPUTS: Record<(typeof JOB_TYPES)[number], Record<string, string>> = {
  INGEST_ASSET: { 'thumbnail.webp': 'image/webp', 'preview.webp': 'image/webp' },
  VECTORIZE_PLAN: { 'plan.webp': 'image/webp' },
  RECONSTRUCT_PHOTOS: { 'plan.webp': 'image/webp', 'photo.glb': 'model/gltf-binary' },
  BUILD_MODEL: { 'model.glb': 'model/gltf-binary' },
};

/** What inspection measured. Nothing here is a real-world dimension: that needs calibration. */
export const inspectionSchema = z.strictObject({
  kind: z.enum(['raster', 'pdf', 'dxf']),
  widthPx: z.number().int().positive().nullable(),
  heightPx: z.number().int().positive().nullable(),
  pageCount: z.number().int().positive().nullable(),
  /** Variance of the Laplacian on a copy at most 1024 px wide. Higher is sharper. */
  sharpness: z.number().nullable(),
  /** Standard deviation of luminance, 0 to 127.5. */
  contrast: z.number().nullable(),
  /** Share of pixels Otsu thresholding calls ink, 0 to 1. */
  inkRatio: z.number().min(0).max(1).nullable(),
  /** Degrees the dominant near-axis lines are off square, when enough lines agree. */
  skewDegrees: z.number().nullable(),
  dxf: z.strictObject({
    units: z.string().max(40).nullable(),
    entityCounts: z.record(z.string(), z.number().int()),
    layerCount: z.number().int(),
    extents: z.strictObject({ width: z.number(), height: z.number() }).nullable(),
  }).nullable(),
  warnings: z.array(z.strictObject({ code: z.string().max(64), message: z.string().max(300) })).max(20),
});
export type Inspection = z.infer<typeof inspectionSchema>;

export const jobEventSchema = z.strictObject({
  attempt: z.number().int().positive(),
  seq: z.number().int().positive(),
  status: z.enum(JOB_STATUSES),
  progress: z.number().min(0).max(100),
  stage: z.string().min(1).max(120),
  error: z.strictObject({
    code: z.string().max(64), message: z.string().max(500), retryable: z.boolean(),
  }).nullish(),
  result: z.union([
    z.strictObject({ inspection: inspectionSchema }), z.strictObject({ plan: planResult }), z.strictObject({ model: modelResult }),
  ]).nullish(),
}).refine((e) => e.status !== 'FAILED' || !!e.error, 'FAILED needs an error')
  .refine((e) => e.status !== 'COMPLETED' || !!e.result, 'COMPLETED needs a result')
  .refine((e) => !['UPLOADED', 'QUEUED', 'CANCELLED'].includes(e.status), 'workers cannot set this status');
export type JobEvent = z.infer<typeof jobEventSchema>;
export interface JobEventAck { accepted: boolean; cancelled: boolean }
