import { QueueService } from '../src/jobs/queue.service';
import { JobsService } from '../src/jobs/jobs.service';
import { bootApp, Client, inspection, INTERNAL, png, webp, type Ctx } from './helpers';

describe('jobs', () => {
  let ctx: Ctx, alice: Client, projectId: string, jobId: string, assetId: string;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.reset();
    alice = await new Client(ctx).register('alice@example.com');
    projectId = await alice.project();
    const { job, asset } = (await alice.upload(projectId, png())).body;
    jobId = job.id;
    assetId = asset.id;
  });

  const event = (body: object) => ctx.http().post(`/internal/v1/jobs/${jobId}/events`).set(INTERNAL).send(body);
  const analyzing = (seq: number, attempt = 1) => ({ attempt, seq, status: 'ANALYZING', progress: 20, stage: 'Reading' });
  const job = async () => (await alice.send('get', `/jobs/${jobId}`)).body;
  const asset = async () => (await alice.send('get', `/projects/${projectId}/assets`)).body[0];
  const age = (ms: number) => ctx.mongo.collection('reconstructionjobs').updateMany({}, { $set: { heartbeatAt: new Date(Date.now() - ms) } });
  const put = (name: string, body: Buffer, attempt = 1) =>
    ctx.http().put(`/internal/v1/jobs/${jobId}/outputs/${name}?attempt=${attempt}`).set(INTERNAL).set('Content-Type', 'application/octet-stream').send(body);

  it('enqueues a payload without paths or user data', async () => {
    expect(await ctx.app.get(QueueService).state('INGEST_ASSET', jobId, 1)).toBe('waiting');
    const data = JSON.parse((await ctx.redis.hget(`bull:recon:${jobId}-1`, 'data'))!);
    expect(Object.keys(data).sort()).toEqual(['attempt', 'contract', 'inputs', 'jobId', 'jobType', 'projectId', 'sourceType', 'timeoutMs']);
  });

  it('refuses internal calls without the token, including with a user session', async () => {
    expect((await ctx.http().post(`/internal/v1/jobs/${jobId}/events`).send(analyzing(1))).status).toBe(401);
    expect((await ctx.http().get(`/internal/v1/jobs/${jobId}/inputs/0?attempt=1`).set('Cookie', alice.cookie)).status).toBe(401);
  });

  it('runs to completion and publishes outputs', async () => {
    expect((await event(analyzing(1))).body).toEqual({ accepted: true, cancelled: false });
    const input = await ctx.http().get(`/internal/v1/jobs/${jobId}/inputs/0?attempt=1`).set(INTERNAL);
    expect(Buffer.compare(input.body, png())).toBe(0);
    expect((await put('thumbnail.webp', webp)).status).toBe(204);
    expect((await put('preview.webp', webp)).status).toBe(204);
    expect((await alice.send('get', `/projects/${projectId}/assets/${assetId}/preview`)).status).toBe(404);
    const done = await event({ attempt: 1, seq: 2, status: 'COMPLETED', progress: 100, stage: 'Done', result: { inspection } });
    expect(done.body.accepted).toBe(true);
    expect(await job()).toMatchObject({ status: 'COMPLETED', progress: 100 });
    expect(await asset()).toMatchObject({ status: 'READY', hasPreview: true, inspection });
    expect((await alice.send('get', `/projects/${projectId}`)).body).toMatchObject({ status: 'FILES_READY', coverAssetId: assetId });
    expect((await alice.send('get', `/projects/${projectId}/assets/${assetId}/preview`)).headers['content-type']).toBe('image/webp');
    expect((await put('preview.webp', webp)).status).toBe(409);
  });

  it('ignores replayed, stale and backwards events', async () => {
    await event({ ...analyzing(5), status: 'OPTIMIZING' });
    expect((await event({ ...analyzing(5), status: 'OPTIMIZING' })).body.accepted).toBe(false);
    expect((await event(analyzing(6))).body.accepted).toBe(false);
    expect((await event(analyzing(7, 2))).body.accepted).toBe(false);
    expect((await job()).status).toBe('OPTIMIZING');
  });

  it('rejects events a worker may not send', async () => {
    expect((await event({ ...analyzing(1), status: 'CANCELLED' })).status).toBe(422);
    expect((await event({ ...analyzing(1), status: 'COMPLETED' })).status).toBe(422);
    expect((await event({ ...analyzing(1), extra: 1 })).status).toBe(422);
  });

  it('only accepts the outputs its job type declares, and only WebP', async () => {
    expect((await put('evil.html', webp)).status).toBe(400);
    expect((await put('constructor', webp)).status).toBe(400);
    expect((await put('preview.webp', Buffer.from('<html>'))).status).toBe(400);
  });

  it('cancels a waiting job and tells a running worker to stop', async () => {
    await event(analyzing(1));
    expect((await alice.send('post', `/jobs/${jobId}/cancel`)).body.status).toBe('CANCELLED');
    expect((await event(analyzing(2))).body).toEqual({ accepted: false, cancelled: true });
    expect((await ctx.http().get(`/internal/v1/jobs/${jobId}/inputs/0?attempt=1`).set(INTERNAL)).status).toBe(409);
    expect((await alice.send('post', `/jobs/${jobId}/cancel`)).status).toBe(409);
    expect((await alice.send('get', `/projects/${projectId}`)).body.status).toBe('NEEDS_ATTENTION');
    const again = await alice.send('post', `/jobs/${jobId}/retry`);
    expect(again.body).toMatchObject({ status: 'QUEUED', error: null });
    expect(await ctx.app.get(QueueService).state('INGEST_ASSET', jobId, 2)).toBe('waiting');
  });

  it('a bad file fails once, rejects the asset and cannot be retried', async () => {
    await event({ ...analyzing(1), status: 'FAILED', error: { code: 'UNREADABLE', message: 'The image is damaged.', retryable: false } });
    expect(await job()).toMatchObject({ status: 'FAILED', retryCount: 0 });
    expect(await asset()).toMatchObject({ status: 'REJECTED', rejectionReason: 'The image is damaged.' });
    expect((await alice.send('post', `/jobs/${jobId}/retry`)).status).toBe(409);
  });

  it('retries transient failures automatically, then gives up', async () => {
    const fail = (attempt: number) => event({ ...analyzing(1, attempt), status: 'FAILED', error: { code: 'CRASH', message: 'x', retryable: true } });
    await fail(1);
    expect(await job()).toMatchObject({ status: 'QUEUED', retryCount: 1 });
    await fail(2);
    await fail(3);
    expect(await job()).toMatchObject({ status: 'FAILED', retryCount: 2 });
    expect((await asset()).status).toBe('PENDING_INSPECTION');
  });

  it('recovers a job whose queue entry was lost', async () => {
    await ctx.app.get(QueueService).removeIfWaiting('INGEST_ASSET', jobId, 1);
    expect(await ctx.app.get(QueueService).state('INGEST_ASSET', jobId, 1)).toBe('missing');
    await age(20_000);
    await ctx.app.get(JobsService).reconcile();
    expect(await ctx.app.get(QueueService).state('INGEST_ASSET', jobId, 1)).toBe('waiting');
  });

  it('replaces a job whose worker died, and fails it when retries run out', async () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      await event(analyzing(1, attempt));
      await age(120_000);
      await ctx.app.get(JobsService).reconcile();
    }
    expect(await job()).toMatchObject({ status: 'FAILED', error: { code: 'WORKER_LOST' } });
    expect((await event(analyzing(9, 3))).body.accepted).toBe(false);
  });

  it('leaves healthy jobs alone', async () => {
    await event(analyzing(1));
    await ctx.app.get(JobsService).reconcile();
    expect(await job()).toMatchObject({ status: 'ANALYZING', retryCount: 0 });
  });
});
