# HTTP API

Base path `/api/v1`. Sessions use an HTTP-only cookie. Every `POST`, `PATCH` and `DELETE` needs an allowed `Origin` and the header
`x-planform-csrf: 1`. Bodies are validated strictly: unknown fields are refused. Shapes are in `packages/contracts/src/dto.ts`.

Errors: `{ statusCode, code, message, fields?, requestId }`. `message` is written for people. `code` is stable.
Another user's resources answer 404.

| Method and path | Purpose |
|---|---|
| `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` | Accounts |
| `GET /account/sessions`, `DELETE /account/sessions/:id`, `POST /account/sessions/end-others` | Where one is signed in |
| `POST /account/password` `{currentPassword, newPassword}` | Ends every other session |
| `POST /account/delete` `{password}` | The account, its projects and files |
| `POST /client-errors` | Errors in the browser. No session needed, limited. |
| `POST /projects`, `GET /projects?page&pageSize&q` | Create, list |
| `GET`, `PATCH`, `DELETE /projects/:id` | Read, rename, delete with all files |
| `POST /projects/:id/uploads` | One multipart file in field `file`. Returns the asset and its job. |
| `GET /projects/:id/assets`, `DELETE /projects/:id/assets/:assetId` | Files |
| `GET /projects/:id/assets/:assetId/original`, `/preview`, `/thumbnail` | Bytes |
| `GET /projects/:id/jobs`, `GET /jobs/:jobId` | Jobs |
| `POST /jobs/:jobId/cancel`, `POST /jobs/:jobId/retry` | Control |
| `POST /projects/:id/reconstruction` `{assetIds}` | Read one floor plan, or 1 or 5 to 40 room photos. Returns a job. |
| `GET`, `PUT /projects/:id/plan` | The draft. Saving needs the `revision` it started from; a stale one answers 409 `REVISION_CONFLICT`. |
| `GET /projects/:id/plan/image` | The straightened drawing that draft coordinates refer to |
| `GET /projects/:id/plan/photo` | Photographed surfaces as GLB, for photo projects |
| `POST /projects/:id/plan/reset` `{revision}` | Back to what was detected |
| `POST /projects/:id/plan/build` `{revision}` | New scene version and model job. 422 `NOT_CALIBRATED` or `PLAN_INVALID`, with the faulty element ids in `fields`. |
| `GET /projects/:id/scene` | The working copy: `{version, revision, dirty, scene}`. With `?version=n`, that saved version. |
| `PATCH /projects/:id/scene` `{revision, operations}` | 1 to 200 operations, all or nothing. 422 `OPERATION_REJECTED` names the one that failed. |
| `GET`, `POST /projects/:id/versions` `{revision, name?}` | List, and save the working copy as a version |
| `POST /projects/:id/versions/:version/restore` `{revision}` | Opens a version, discarding unsaved changes |
| `POST /projects/:id/export` `{version?}`, `GET /projects/:id/exports`, `GET /projects/:id/exports/:exportId/file` | GLB files |
| `POST /projects/:id/design` `{revision, prompt, roomId}` | Proposals, stored for 24 hours. Changes nothing. Limit 60 per 10 minutes. |
| `POST /projects/:id/design/preview` `{proposalId, variant}` | The scene as it would be |
| `POST /projects/:id/design/apply` `{proposalId, variant, revision}` | Applies it and saves a version. 409 `PROPOSAL_STALE` if the scene has changed. |
| `GET /projects/:id/design` | Designs applied so far |
| `GET /projects/:id/events` | Server-Sent Events: `ready`, `update`, `ping` |
| `GET /system/capabilities` | Engines actually installed, workers online |
| `GET /health/live`, `GET /health/ready` | Container checks, not routed publicly |


