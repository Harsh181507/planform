import type {
  ApiError, AssetDto, ChangePasswordInput, SessionDto, CapabilitiesDto, CreateProjectInput, JobDto, ExportDto, LoginInput, Page, PlanDto, ProjectDto, RegisterInput,
  DesignAppliedDto, DesignPreviewDto, DesignProposalDto, DesignVersionDto, SavePlanInput, SceneRevisionDto, SceneVersionDto, UpdateProjectInput, WorkingSceneDto,
  UploadDto, UserDto,
} from '@planform/contracts';
import type { SceneDocument, SceneOperation } from '@planform/scene-schema';

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiFailure';
  }
}

const OFFLINE = 'Planform could not be reached. Check your connection and try again.';

function failure(status: number, body: string): ApiFailure {
  try {
    const e = JSON.parse(body) as ApiError;
    if (e.code && e.message) return new ApiFailure(status, e.code, e.message, e.fields);
  } catch {
    // A proxy answered instead of the API.
  }
  return new ApiFailure(status, 'UNEXPECTED', status >= 500 ? OFFLINE : 'The request was refused.');
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method, signal, credentials: 'same-origin',
      headers: { 'x-planform-csrf': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiFailure(0, 'NETWORK', OFFLINE);
  }
  const text = await res.text();
  if (!res.ok) throw failure(res.status, text);
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  me: () => call<UserDto>('GET', '/auth/me'),
  register: (b: RegisterInput) => call<UserDto>('POST', '/auth/register', b),
  login: (b: LoginInput) => call<UserDto>('POST', '/auth/login', b),
  logout: () => call<void>('POST', '/auth/logout'),
  sessions: () => call<SessionDto[]>('GET', '/account/sessions'),
  endSession: (id: string) => call<void>('DELETE', `/account/sessions/${id}`),
  endOtherSessions: () => call<void>('POST', '/account/sessions/end-others'),
  changePassword: (b: ChangePasswordInput) => call<void>('POST', '/account/password', b),
  deleteAccount: (password: string) => call<void>('POST', '/account/delete', { password }),
  projects: (q: { page: number; q: string }, signal?: AbortSignal) =>
    call<Page<ProjectDto>>('GET', `/projects?${new URLSearchParams({ page: String(q.page), ...(q.q ? { q: q.q } : {}) })}`, undefined, signal),
  project: (id: string) => call<ProjectDto>('GET', `/projects/${id}`),
  createProject: (b: CreateProjectInput) => call<ProjectDto>('POST', '/projects', b),
  updateProject: (id: string, b: UpdateProjectInput) => call<ProjectDto>('PATCH', `/projects/${id}`, b),
  deleteProject: (id: string) => call<void>('DELETE', `/projects/${id}`),
  assets: (id: string) => call<AssetDto[]>('GET', `/projects/${id}/assets`),
  deleteAsset: (id: string, assetId: string) => call<void>('DELETE', `/projects/${id}/assets/${assetId}`),
  jobs: (id: string) => call<JobDto[]>('GET', `/projects/${id}/jobs`),
  cancelJob: (id: string) => call<JobDto>('POST', `/jobs/${id}/cancel`),
  retryJob: (id: string) => call<JobDto>('POST', `/jobs/${id}/retry`),
  reconstruct: (id: string, assetIds: string[]) => call<JobDto>('POST', `/projects/${id}/reconstruction`, { assetIds }),
  plan: (id: string) => call<PlanDto>('GET', `/projects/${id}/plan`),
  savePlan: (id: string, b: SavePlanInput) => call<PlanDto>('PUT', `/projects/${id}/plan`, b),
  resetPlan: (id: string, revision: number) => call<PlanDto>('POST', `/projects/${id}/plan/reset`, { revision }),
  buildPlan: (id: string, revision: number) => call<{ scene: SceneVersionDto; job: JobDto | null }>('POST', `/projects/${id}/plan/build`, { revision }),
  versions: (id: string) => call<SceneVersionDto[]>('GET', `/projects/${id}/versions`),
  scene: (id: string, version: number) => call<{ version: number; scene: SceneDocument }>('GET', `/projects/${id}/scene?version=${version}`),
  designs: (id: string) => call<DesignVersionDto[]>('GET', `/projects/${id}/design`),
  design: (id: string, revision: number, prompt: string, roomId: string | null) => call<DesignProposalDto>('POST', `/projects/${id}/design`, { revision, prompt, roomId }),
  designPreview: (id: string, proposalId: string, variant: number) => call<DesignPreviewDto>('POST', `/projects/${id}/design/preview`, { proposalId, variant }),
  designApply: (id: string, proposalId: string, variant: number, revision: number) => call<DesignAppliedDto>('POST', `/projects/${id}/design/apply`, { proposalId, variant, revision }),
  working: (id: string) => call<WorkingSceneDto>('GET', `/projects/${id}/scene`),
  patchScene: (id: string, revision: number, operations: SceneOperation[]) => call<SceneRevisionDto>('PATCH', `/projects/${id}/scene`, { revision, operations }),
  saveVersion: (id: string, revision: number, name?: string) => call<SceneVersionDto>('POST', `/projects/${id}/versions`, { revision, name }),
  restoreVersion: (id: string, version: number, revision: number) => call<WorkingSceneDto>('POST', `/projects/${id}/versions/${version}/restore`, { revision }),
  requestExport: (id: string, version: number) => call<{ job: JobDto | null; export: ExportDto | null }>('POST', `/projects/${id}/export`, { version }),
  capabilities: () => call<CapabilitiesDto>('GET', '/system/capabilities'),
};

export const assetUrl = (projectId: string, assetId: string, variant: 'original' | 'preview' | 'thumbnail') =>
  `/api/v1/projects/${projectId}/assets/${assetId}/${variant}`;

export const exportUrl = (projectId: string, exportId: string) => `/api/v1/projects/${projectId}/exports/${exportId}/file`;

export const photoUrl = (projectId: string) => `/api/v1/projects/${projectId}/plan/photo`;

/** XMLHttpRequest because fetch cannot report upload progress. */
export function uploadFile(projectId: string, file: File, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<UploadDto> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/v1/projects/${projectId}/uploads`);
    xhr.setRequestHeader('x-planform-csrf', '1');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve(JSON.parse(xhr.responseText)) : reject(failure(xhr.status, xhr.responseText)));
    xhr.onerror = () => reject(new ApiFailure(0, 'NETWORK', 'The upload was interrupted. Try again.'));
    xhr.onabort = () => reject(new ApiFailure(0, 'ABORTED', 'Upload stopped'));
    signal.addEventListener('abort', () => xhr.abort());
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
