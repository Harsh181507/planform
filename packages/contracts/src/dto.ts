import { z } from 'zod';
import { PROJECT_TYPES, SOURCE_TYPES } from './enums';
import type { AssetStatus, JobStatus, JobType, ProjectStatus, ProjectType, SourceType } from './enums';
import type { Inspection } from './queue';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));
export const passwordSchema = z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters');

export const registerSchema = z.strictObject({
  name: z.string().trim().min(1, 'Enter your name').max(80),
  email,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.strictObject({ email, password: z.string().min(1, 'Enter your password').max(128) });
export type LoginInput = z.infer<typeof loginSchema>;

const projectName = z.string().trim().min(1, 'Name the project').max(120);
export const createProjectSchema = z.strictObject({
  projectName,
  projectType: z.enum(PROJECT_TYPES),
  sourceType: z.enum(SOURCE_TYPES),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

/** sourceType is fixed at creation: it decides which files and which pipeline are valid. */
export const updateProjectSchema = z
  .strictObject({ projectName: projectName.optional(), projectType: z.enum(PROJECT_TYPES).optional() })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Nothing to update');
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
  q: z.string().trim().max(120).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export interface UserDto { id: string; name: string; email: string; role: 'USER' | 'ADMIN'; createdAt: string }
export interface ProjectDto {
  id: string; projectName: string; projectType: ProjectType; sourceType: SourceType; status: ProjectStatus;
  activeSceneVersion: number | null; assetCount: number; coverAssetId: string | null; createdAt: string; updatedAt: string;
}
export interface AssetDto {
  id: string; projectId: string; originalName: string; fileSize: number; mimeType: string; status: AssetStatus;
  rejectionReason: string | null; inspection: Inspection | null; hasPreview: boolean; createdAt: string;
}
export interface JobDto {
  id: string; projectId: string; assetId: string | null; sceneVersion: number | null; jobType: JobType; status: JobStatus; progress: number;
  currentStage: string; error: { code: string; message: string; retryable: boolean } | null;
  retryCount: number; createdAt: string; completedAt: string | null;
}
export interface UploadDto { asset: AssetDto; job: JobDto }
export interface Page<T> { items: T[]; page: number; pageSize: number; total: number }

export interface ApiError { statusCode: number; code: string; message: string; fields?: Record<string, string>; requestId?: string }

/** Server-Sent Events on GET /projects/:id/events */
export type ProjectEvent = { type: 'job'; job: JobDto } | { type: 'asset'; asset: AssetDto };

export interface EngineStatus { name: string; purpose: string; available: boolean; detail: string }
export interface CapabilitiesDto { reachable: boolean; device: string | null; workersOnline: number; engines: EngineStatus[] }
