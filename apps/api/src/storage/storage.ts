import type { Readable } from 'node:stream';

export interface TempFile { path: string; size: number; sha256: string; head: Buffer }

/** Keys are server-generated, forward-slash separated and relative. Absolute paths stay inside the implementation. */
export abstract class Storage {
  abstract writeTemp(source: Readable, maxBytes: number): Promise<TempFile>;
  abstract discardTemp(temp: TempFile): Promise<void>;
  abstract commit(temp: TempFile, key: string): Promise<void>;
  abstract move(from: string, to: string): Promise<void>;
  abstract open(key: string): Promise<{ stream: Readable; size: number }>;
  abstract exists(key: string): Promise<boolean>;
  abstract remove(key: string): Promise<void>;
  abstract space(): Promise<{ free: number; total: number }>;
  abstract checkWritable(): Promise<void>;
  abstract cleanTemp(olderThanMs: number): Promise<number>;
}

export class TooLargeError extends Error {}

export const keys = {
  project: (projectId: string) => `projects/${projectId}`,
  asset: (projectId: string, assetId: string) => `projects/${projectId}/${assetId}`,
  original: (projectId: string, assetId: string, ext: string) => `projects/${projectId}/${assetId}/original.${ext}`,
  derived: (projectId: string, assetId: string, name: string) => `projects/${projectId}/${assetId}/derived/${name}`,
  planDir: (projectId: string, jobId: string) => `projects/${projectId}/plans/${jobId}`,
  plan: (projectId: string, jobId: string) => `projects/${projectId}/plans/${jobId}/plan.webp`,
  photoMesh: (projectId: string, jobId: string) => `projects/${projectId}/plans/${jobId}/photo.glb`,
  model: (projectId: string, jobId: string) => `projects/${projectId}/models/${jobId}/model.glb`,
  stagingRoot: (jobId: string) => `staging/${jobId}`,
  staged: (jobId: string, attempt: number, name: string) => `staging/${jobId}/${attempt}/${name}`,
};
