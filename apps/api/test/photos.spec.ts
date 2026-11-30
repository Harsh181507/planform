import { bootApp, Client, inspection, INTERNAL, png, webp, type Ctx } from './helpers';
import { QueueService } from '../src/jobs/queue.service';

const id = (k: string, n: number) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n: number, start: number[], end: number[]) => ({ id: id('wall', n), start, end, thickness: 12, confidence: 0.6, origin: 'detected', confirmed: false });
const draft = {
  imageWidth: 620, imageHeight: 700, mode: 'photo-single', rotationDegrees: 0, suggestedCalibration: null, warnings: [{ code: 'APPROXIMATE', message: 'Estimates' }],
  geometry: { walls: [wall(1, [94, 94], [526, 94]), wall(2, [526, 94], [526, 606]), wall(3, [526, 606], [94, 606]), wall(4, [94, 606], [94, 94])], openings: [] },
  photo: {
    pixelsPerMeter: 100, scaleSource: 'camera-height', wallHeight: null, objects: [], surfaces: { floor: null, ceiling: null, walls: {} }, category: 'unknown', unseenWalls: [],
    stats: { images: 1, registered: 1, reprojectionErrorPx: null, points: 10, planarity: 0.5 },
  },
};
const glb = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(40)]);

describe('room photos', () => {
  let ctx: Ctx, alice: Client, projectId: string, photos: string[];
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());
  const P = (path: string) => `/projects/${projectId}${path}`;
  const finish = (jobId: string, result: object, seq = 1) =>
    ctx.http().post(`/internal/v1/jobs/${jobId}/events`).set(INTERNAL).send({ attempt: 1, seq, status: 'COMPLETED', progress: 100, stage: 'x', result });
  const put = (jobId: string, name: string, body: Buffer) =>
    ctx.http().put(`/internal/v1/jobs/${jobId}/outputs/${name}?attempt=1`).set(INTERNAL).set('Content-Type', 'application/octet-stream').send(body);
  const start = (assetIds: string[]) => alice.send('post', P('/reconstruction')).send({ assetIds });

  beforeEach(async () => {
    await ctx.reset();
    alice = await new Client(ctx).register('alice@example.com');
    projectId = await alice.project('ROOM_PHOTOS');
    photos = [];
    for (let i = 0; i < 6; i++) {
      const up = (await alice.upload(projectId, png(`photo ${i}`))).body;
      await finish(up.job.id, { inspection });
      photos.push(up.asset.id);
    }
  });

  it('takes one photo or at least five, each once, and only its own', async () => {
    expect((await start(photos.slice(0, 3))).body.code).toBe('TOO_FEW_PHOTOS');
    expect((await start([photos[0]!, photos[0]!])).status).toBe(422);
    expect((await start([])).status).toBe(422);
    const other = await alice.project();
    const foreign = (await alice.upload(other, png('other'))).body.asset.id;
    expect((await start([...photos.slice(0, 5), foreign])).status).toBe(404);
    expect((await start(photos)).body).toMatchObject({ jobType: 'RECONSTRUCT_PHOTOS', status: 'QUEUED' });
    expect((await start(photos)).body.code).toBe('ALREADY_RUNNING');
  });

  it('a floor plan project takes exactly one file', async () => {
    const plan = await alice.project();
    expect((await alice.send('post', `/projects/${plan}/reconstruction`).send({ assetIds: photos.slice(0, 5) })).body.code).toBe('ONE_PLAN');
  });

  it('queues photo work apart from the rest, with every file in order', async () => {
    const job = (await start([...photos].reverse())).body;
    const q = ctx.app.get(QueueService);
    expect(await q.state('RECONSTRUCT_PHOTOS', job.id, 1)).toBe('waiting');
    expect(await q.state('INGEST_ASSET', job.id, 1)).toBe('missing');
    const data = JSON.parse((await ctx.redis.hget(`bull:photo:${job.id}-1`, 'data'))!);
    expect(data.inputs).toHaveLength(6);
    expect(data.timeoutMs).toBeGreaterThan(600_000);
    for (const [i, n] of [[0, 5], [5, 0]] as const) {
      const r = await ctx.http().get(`/internal/v1/jobs/${job.id}/inputs/${i}?attempt=1`).set(INTERNAL);
      expect(Buffer.compare(r.body, png(`photo ${n}`))).toBe(0);
    }
    expect((await ctx.http().get(`/internal/v1/jobs/${job.id}/inputs/6?attempt=1`).set(INTERNAL)).status).toBe(404);
    expect((await ctx.http().get(`/internal/v1/jobs/${job.id}/inputs/-1?attempt=1`).set(INTERNAL)).status).toBe(422);
  });

  it('becomes an editable room that builds without a measurement and says it is approximate', async () => {
    const job = (await start([photos[0]!])).body;
    await put(job.id, 'plan.webp', webp);
    expect((await put(job.id, 'photo.glb', webp)).status).toBe(400);
    await put(job.id, 'photo.glb', glb);
    expect((await finish(job.id, { plan: draft })).body.accepted).toBe(true);
    const p = (await alice.send('get', P('/plan'))).body;
    expect(p).toMatchObject({ mode: 'photo-single', calibration: null, photo: { scaleSource: 'camera-height' } });
    expect((await alice.send('get', P('/plan/photo'))).headers['content-type']).toBe('model/gltf-binary');
    const b = await alice.send('post', P('/plan/build')).send({ revision: p.revision });
    expect(b.body.scene).toMatchObject({ version: 1, walls: 4, rooms: 1 });
    const scene = (await alice.send('get', P('/scene'))).body.scene;
    expect(scene.metadata).toMatchObject({ scaleStatus: 'approximate', sourceType: 'ROOM_PHOTOS' });
  });

  it('refuses a photo result that does not say what it saw', async () => {
    const job = (await start([photos[0]!])).body;
    await put(job.id, 'plan.webp', webp);
    const { photo: _, ...bare } = draft;
    expect((await finish(job.id, { plan: bare })).body.code).toBe('WRONG_RESULT');
  });

  it('a set that cannot be joined fails with advice and leaves the photos usable', async () => {
    const job = (await start(photos)).body;
    await ctx.http().post(`/internal/v1/jobs/${job.id}/events`).set(INTERNAL).send({
      attempt: 1, seq: 1, status: 'FAILED', progress: 20, stage: 'x', error: { code: 'LOW_OVERLAP', message: 'Only 2 of 6 photos could be joined.', retryable: false },
    });
    expect((await alice.send('get', P('/assets'))).body.every((a: { status: string }) => a.status === 'READY')).toBe(true);
    expect((await start([photos[0]!])).status).toBe(201);
  });

  it('deleting a photo stops the work that needs it, and nobody else can see any of it', async () => {
    const job = (await start(photos)).body;
    await alice.send('delete', P(`/assets/${photos[3]}`)).expect(204);
    expect((await alice.send('get', `/jobs/${job.id}`)).body.status).toBe('CANCELLED');
    const bob = await new Client(ctx).register('bob@example.com');
    expect((await bob.send('get', P('/plan/photo'))).status).toBe(404);
    expect((await bob.send('post', P('/reconstruction')).send({ assetIds: [photos[0]] })).status).toBe(404);
  });
});
