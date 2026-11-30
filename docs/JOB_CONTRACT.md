# Job contract: API (Node) and workers (Python, Blender)

## Transport

- Queues `recon` and `photo` in Redis, BullMQ 5 (Node producer), Python `bullmq` consumer. Change the two pins together.
- BullMQ job id: `<jobId>-<attempt>`. The attempt is part of the id, so re-adding is idempotent and a retry is a new entry.
- BullMQ `attempts` is 1. Retries belong to the API state machine, so there is one place that counts them.

## Payload (`packages/contracts/src/queue.ts`, `planform_recon/contract.py`)

```json
{ "contract": 3, "jobId": "…", "attempt": 1, "jobType": "VECTORIZE_PLAN", "projectId": "…",
  "inputs": [{ "mimeType": "image/png" }], "sourceType": "FLOOR_PLAN", "timeoutMs": 120000 }
```

| Job type | Input | Outputs | Result |
|---|---|---|---|
| `INGEST_ASSET` | the upload | `preview.webp`, `thumbnail.webp` | `inspection` |
| `VECTORIZE_PLAN` | the upload | `plan.webp` | `plan` |
| `RECONSTRUCT_PHOTOS`, queue `photo` | 1 or 5 to 40 uploads | `plan.webp`, `photo.glb` | `plan` with `photo` |
| `BUILD_MODEL` | scene document | `model.glb` | `model` |

No paths, no credentials, no user data. Workers fetch everything else by job id.

## Internal HTTP, `Authorization: Bearer $INTERNAL_API_TOKEN`

| Call | Purpose |
|---|---|
| `GET /internal/v1/jobs/:id/inputs/:index?attempt=n` | Stream one source file |
| `PUT /internal/v1/jobs/:id/outputs/:name?attempt=n` | Upload an output. Names are allow-listed per job type. |
| `POST /internal/v1/jobs/:id/events` | Progress, heartbeat or a terminal result |

Event: `{ attempt, seq, status, progress, stage, error?, result? }`. Response: `{ accepted, cancelled }`.

- Events whose `attempt` is stale, or whose `seq` is not greater than the last, are not applied (`accepted: false`).
- `cancelled: true` means stop: kill the child process, upload nothing, finish quietly.
- `input` and `outputs` answer 409 for stale attempts and finished jobs.
- Outputs land in an attempt-specific staging folder and are published only by a `COMPLETED` event.

## States

`UPLOADED > QUEUED > ANALYZING > SEGMENTING > RECONSTRUCTING > GENERATING_GEOMETRY > OPTIMIZING > EXPORTING > COMPLETED`,
plus `FAILED` and `CANCELLED`. A job may skip stages and may not move backwards. Terminal states change only through an
explicit retry, which increments `attempt`.

## Failure handling

| Event | Outcome |
|---|---|
| API dies after saving the job, before enqueueing | Reconciler re-adds QUEUED jobs (idempotent id) |
| Worker dies mid-job | Heartbeat goes stale, the reconciler retries up to the limit, then FAILED |
| Child process hangs | Worker kills it at `timeoutMs` |
| Bad file | `FAILED` with `retryable: false`, asset REJECTED with a reason the user can act on |
| API briefly unreachable from worker | Callback retried with backoff; then the heartbeat path above |
