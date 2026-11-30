export const PROJECT_TYPES = ['HOUSE', 'APARTMENT', 'ROOM', 'OFFICE', 'OTHER'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const SOURCE_TYPES = ['FLOOR_PLAN', 'ROOM_PHOTOS'] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const PROJECT_STATUSES = ['DRAFT', 'PROCESSING', 'FILES_READY', 'PLAN_DRAFT', 'MODEL_READY', 'NEEDS_ATTENTION'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const ASSET_STATUSES = ['PENDING_INSPECTION', 'READY', 'REJECTED'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const JOB_TYPES = ['INGEST_ASSET', 'VECTORIZE_PLAN', 'RECONSTRUCT_PHOTOS', 'BUILD_MODEL'] as const;
export type JobType = (typeof JOB_TYPES)[number];

/** Order matters: a running job may skip stages but never move to an earlier one. */
export const JOB_STAGE_ORDER = [
  'UPLOADED', 'QUEUED', 'ANALYZING', 'SEGMENTING', 'RECONSTRUCTING',
  'GENERATING_GEOMETRY', 'OPTIMIZING', 'EXPORTING', 'COMPLETED',
] as const;
export const JOB_STATUSES = [...JOB_STAGE_ORDER, 'FAILED', 'CANCELLED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const TERMINAL_JOB_STATUSES: readonly JobStatus[] = ['COMPLETED', 'FAILED', 'CANCELLED'];
export const ACTIVE_JOB_STATUSES: readonly JobStatus[] = JOB_STATUSES.filter((s) => !TERMINAL_JOB_STATUSES.includes(s));

export const isTerminal = (status: JobStatus): boolean => TERMINAL_JOB_STATUSES.includes(status);

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  if (isTerminal(from)) return false;
  if (to === 'FAILED' || to === 'CANCELLED') return true;
  const order = JOB_STAGE_ORDER as readonly string[];
  return order.indexOf(to) >= order.indexOf(from);
}
