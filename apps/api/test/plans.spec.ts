import { DEFAULT_PLAN_SETTINGS } from '@planform/contracts';
import { bootApp, Client, inspection, INTERNAL, png, webp, type Ctx } from './helpers';

const id = (k: string, n: number) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n: number, start: number[], end: number[]) => ({ id: id('wall', n), start, end, thickness: 20, confidence: 0.9, origin: 'detected', confirmed: false });
const geometry = {
  walls: [wall(1, [0, 0], [600, 0]), wall(2, [600, 0], [600, 400]), wall(3, [600, 400], [0, 400]), wall(4, [0, 400], [0, 0])],
  openings: [{
    id: id('open', 1), wallId: id('wall', 1), kind: 'door', offset: 200, width: 90, hinge: null, side: null, confidence: 0.8, origin: 'detected', confirmed: false,
  }],
};
const plan = { imageWidth: 800, imageHeight: 600, mode: 'filled', rotationDegrees: 0, geometry, suggestedCalibration: null, warnings: [] };
const model = { triangles: 12, nodes: 4, bounds: { width: 6.2, height: 2.6, depth: 4.2 } };
const glb = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(40)]);
const calibration = { pointA: [0, 0], pointB: [600, 0], distanceMeters: 6, source: 'user' };

describe('plans, scenes and exports', () => {
  let ctx: Ctx, alice: Client, projectId: string, assetId: string;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());

  const post = (jobId: string, body: object) => ctx.http().post(`/internal/v1/jobs/${jobId}/events`).set(INTERNAL).send(body);
  const put = (jobId: string, name: string, body: Buffer) =>
    ctx.http().put(`/internal/v1/jobs/${jobId}/outputs/${name}?attempt=1`).set(INTERNAL).set('Content-Type', 'application/octet-stream').send(body);
  const finish = (jobId: string, result: object, seq = 1) => post(jobId, { attempt: 1, seq, status: 'COMPLETED', progress: 100, stage: 'Done', result });
  const P = (path: string) => `/projects/${projectId}${path}`;
  const start = (asset = assetId) => alice.send('post', P('/reconstruction')).send({ assetIds: [asset] });

  async function readPlan(result: object = plan) {
    const job = (await start()).body;
    await put(job.id, 'plan.webp', webp);
    const done = await finish(job.id, { plan: result });
    expect(done.body).toEqual({ accepted: true, cancelled: false });
    return (await alice.send('get', P('/plan'))).body;
  }
  const save = (p: { revision: number }, over: object = {}) => alice.send('put', P('/plan')).send({
    revision: p.revision, geometry, calibration, settings: DEFAULT_PLAN_SETTINGS, labels: [], ...over,
  });
  async function built() {
    const saved = (await save(await readPlan())).body;
    const r = await alice.send('post', P('/plan/build')).send({ revision: saved.revision });
    return { saved, ...r.body } as { saved: { revision: number }; scene: { version: number }; job: { id: string } };
  }

  beforeEach(async () => {
    await ctx.reset();
    alice = await new Client(ctx).register('alice@example.com');
    projectId = await alice.project();
    const up = (await alice.upload(projectId, png())).body;
    assetId = up.asset.id;
    await finish(up.job.id, { inspection });
  });

  it('reads a plan into an editable draft', async () => {
    const p = await readPlan();
    expect(p).toMatchObject({ revision: 1, mode: 'filled', calibration: null, geometry, detected: geometry });
    expect((await alice.send('get', P('/plan/image'))).headers['content-type']).toBe('image/webp');
    expect((await alice.send('get', P(''))).body.status).toBe('PLAN_DRAFT');
  });

  it('refuses files that are not ready, and parallel reads', async () => {
    const other = (await alice.upload(projectId, png('x'))).body.asset.id;
    expect((await start(other)).body.code).toBe('FILE_NOT_READY');
    await start();
    expect((await start()).body.code).toBe('ALREADY_RUNNING');
    expect((await alice.send('post', P('/reconstruction')).send({ assetIds: [assetId, assetId] })).status).toBe(422);
  });

  it('a failed read does not reject the file', async () => {
    const job = (await start()).body;
    await post(job.id, { attempt: 1, seq: 1, status: 'FAILED', progress: 1, stage: 'x', error: { code: 'X', message: 'No', retryable: false } });
    expect((await alice.send('get', P('/assets'))).body[0].status).toBe('READY');
  });

  it('rejects a result of the wrong kind, and completion without its file', async () => {
    const job = (await start()).body;
    expect((await finish(job.id, { inspection })).status).toBe(400);
    expect((await finish(job.id, { plan }, 2)).body.code).toBe('MISSING_OUTPUT');
    expect((await alice.send('get', `/jobs/${job.id}`)).body.status).not.toBe('COMPLETED');
  });

  it('publishing the same result twice changes nothing', async () => {
    const job = (await start()).body;
    await put(job.id, 'plan.webp', webp);
    await finish(job.id, { plan });
    await finish(job.id, { plan }, 2);
    expect((await alice.send('get', P('/plan'))).body.revision).toBe(1);
  });

  it('saves edits with optimistic locking and can return to the detected plan', async () => {
    const p = await readPlan();
    const edited = { ...geometry, openings: [] };
    const s = await save(p, { geometry: edited });
    expect(s.body).toMatchObject({ revision: 2, geometry: edited, detected: geometry });
    expect((await save(p)).body.code).toBe('REVISION_CONFLICT');
    const r = await alice.send('post', P('/plan/reset')).send({ revision: 2 });
    expect(r.body).toMatchObject({ revision: 3, geometry });
  });

  it('validates drafts strictly', async () => {
    const p = await readPlan();
    for (const bad of [
      { geometry: { ...geometry, walls: [{ ...geometry.walls[0], thickness: -1 }] } },
      { geometry: { ...geometry, walls: [{ ...geometry.walls[0], id: 'wall_$where' }] } },
      { calibration: { ...calibration, pointB: [1, 0] } }, { calibration: { ...calibration, distanceMeters: 0 } }, { extra: 1 },
    ]) expect((await save(p, bad)).status).toBe(422);
  });

  it('reading again replaces the draft and its drawing, keeps height settings, and moves the revision on', async () => {
    const p = await readPlan();
    const settings = { ...DEFAULT_PLAN_SETTINGS, wallHeight: { value: 3, source: 'user' } };
    await save(p, { settings });
    const files = ctx.storedFiles().length;
    const again = await readPlan();
    expect(again).toMatchObject({ revision: 3, calibration: null, settings });
    expect(ctx.storedFiles()).toHaveLength(files);
  });

  it('will not build without a scale, from a stale revision, or from an invalid plan', async () => {
    const p = await readPlan();
    const build = (revision: number) => alice.send('post', P('/plan/build')).send({ revision });
    expect((await build(p.revision)).body.code).toBe('NOT_CALIBRATED');
    const s = (await save(p, { geometry: { ...geometry, openings: [{ ...geometry.openings[0], offset: 590 }] } })).body;
    expect((await build(p.revision)).body.code).toBe('REVISION_CONFLICT');
    const bad = await build(s.revision);
    expect(bad.status).toBe(422);
    expect(Object.keys(bad.body.fields)).toEqual([id('open', 1)]);
  });

  it('builds a metric scene, then publishes a downloadable model', async () => {
    const { scene, job } = await built();
    expect(scene).toMatchObject({ version: 1, active: true, rooms: 1, walls: 4, openings: 1, model: null });
    const stored = (await alice.send('get', P('/scene'))).body.scene;
    expect(stored.metadata.scaleStatus).toBe('metric');
    expect(stored.walls[0].end).toEqual([6, 0]);

    const input = await ctx.http().get(`/internal/v1/jobs/${job.id}/inputs/0?attempt=1`).set(INTERNAL).buffer(true).parse((res, cb) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => cb(null, d));
    });
    expect(JSON.parse(input.body)).toEqual(stored);

    expect((await put(job.id, 'model.glb', webp)).status).toBe(400);
    expect((await put(job.id, 'model.glb', glb)).status).toBe(204);
    expect((await finish(job.id, { model })).body.accepted).toBe(true);
    const [v] = (await alice.send('get', P('/versions'))).body;
    expect(v.model).toMatchObject({ format: 'glb', fileSize: glb.length, stats: model });
    const file = await alice.send('get', P(`/exports/${v.model.id}/file`)).buffer(true);
    expect(file.headers['content-type']).toBe('model/gltf-binary');
    expect(file.headers['content-disposition']).toMatch(/Flat%20v1\.glb/);
    expect((await alice.send('get', P(''))).body).toMatchObject({ status: 'MODEL_READY', activeSceneVersion: 1 });
  });

  it('building the same revision twice makes one version and one job', async () => {
    const { saved, job } = await built();
    const again = (await alice.send('post', P('/plan/build')).send({ revision: saved.revision })).body;
    expect([again.scene.version, again.job.id]).toEqual([1, job.id]);
    await put(job.id, 'model.glb', glb);
    await finish(job.id, { model });
    const third = (await alice.send('post', P('/plan/build')).send({ revision: saved.revision })).body;
    expect(third.job).toBeNull();
    expect((await alice.send('post', P('/export')).send({})).body.export.sceneVersion).toBe(1);
  });

  it('a changed plan makes a new version and keeps the old one', async () => {
    const { saved } = await built();
    const s = (await save(saved, { geometry: { ...geometry, openings: [] } })).body;
    const b = (await alice.send('post', P('/plan/build')).send({ revision: s.revision })).body;
    expect(b.scene).toMatchObject({ version: 2, openings: 0 });
    expect((await alice.send('get', P('/scene?version=1'))).body.scene.openings).toHaveLength(1);
  });

  it('hides everything from other users and removes everything with the project', async () => {
    const { job, saved } = await built();
    await put(job.id, 'model.glb', glb);
    await finish(job.id, { model });
    const exportId = (await alice.send('get', P('/exports'))).body[0].id;
    const bob = await new Client(ctx).register('bob@example.com');
    const tries = [
      bob.send('post', P('/reconstruction')).send({ assetIds: [assetId] }), bob.send('get', P('/plan')), bob.send('get', P('/plan/image')), bob.send('get', P('/scene')),
      bob.send('put', P('/plan')).send({ revision: 1, geometry, calibration, settings: DEFAULT_PLAN_SETTINGS, labels: [] }),
      bob.send('post', P('/plan/reset')).send({ revision: 1 }), bob.send('post', P('/plan/build')).send({ revision: saved.revision }),
      bob.send('get', P('/versions')), bob.send('get', P('/exports')), bob.send('post', P('/export')).send({}), bob.send('get', P(`/exports/${exportId}/file`)),
    ];
    for (const t of tries) expect((await t).status).toBe(404);
    const own = await bob.project();
    expect((await bob.send('get', `/projects/${own}/exports/${exportId}/file`)).status).toBe(404);
    await alice.send('delete', P('')).expect(204);
    for (const c of ['plandrafts', 'scenes', 'exports']) expect(await ctx.mongo.collection(c).countDocuments({})).toBe(0);
  });
});
