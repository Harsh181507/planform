import { DEFAULT_PLAN_SETTINGS } from '@planform/contracts';
import { placeItem } from '@planform/scene-geometry';
import type { SceneDocument } from '@planform/scene-schema';
import { bootApp, Client, inspection, INTERNAL, png, webp, type Ctx } from './helpers';

const id = (k: string, n: number) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n: number, start: number[], end: number[]) => ({ id: id('wall', n), start, end, thickness: 20, confidence: 0.9, origin: 'detected', confirmed: false });
const geometry = { walls: [wall(1, [0, 0], [600, 0]), wall(2, [600, 0], [600, 400]), wall(3, [600, 400], [0, 400]), wall(4, [0, 400], [0, 0])], openings: [] };
const plan = { imageWidth: 800, imageHeight: 600, mode: 'filled', rotationDegrees: 0, geometry, suggestedCalibration: null, warnings: [] };
const calibration = { pointA: [0, 0], pointB: [600, 0], distanceMeters: 6, source: 'user' };

describe('scene editing', () => {
  let ctx: Ctx, alice: Client, projectId: string, level: string;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());

  const P = (path: string) => `/projects/${projectId}${path}`;
  const finish = (jobId: string, result: object) =>
    ctx.http().post(`/internal/v1/jobs/${jobId}/events`).set(INTERNAL).send({ attempt: 1, seq: 1, status: 'COMPLETED', progress: 100, stage: 'x', result });
  const working = async (): Promise<{ version: number; revision: number; dirty: boolean; scene: SceneDocument }> => (await alice.send('get', P('/scene'))).body;
  const patch = (revision: number, operations: object[]) => alice.send('patch', P('/scene')).send({ revision, operations });
  const add = (item = 'chair', at: [number, number, number] = [3, 0, 2]) => ({ op: 'ADD_OBJECT', object: placeItem(item, level, at) });
  const savePlan = async (over: object = {}) => {
    const p = (await alice.send('get', P('/plan'))).body;
    return (await alice.send('put', P('/plan')).send({ revision: p.revision, geometry, calibration, settings: DEFAULT_PLAN_SETTINGS, labels: [], ...over })).body;
  };
  const build = async (over?: object) => (await alice.send('post', P('/plan/build')).send({ revision: (await savePlan(over)).revision })).body;

  beforeEach(async () => {
    await ctx.reset();
    alice = await new Client(ctx).register('alice@example.com');
    projectId = await alice.project();
    const up = (await alice.upload(projectId, png())).body;
    await finish(up.job.id, { inspection });
    const job = (await alice.send('post', P('/reconstruction')).send({ assetIds: [up.asset.id] })).body;
    await ctx.http().put(`/internal/v1/jobs/${job.id}/outputs/plan.webp?attempt=1`).set(INTERNAL).set('Content-Type', 'application/octet-stream').send(webp);
    await finish(job.id, { plan });
    await build();
    level = (await working()).scene.levels[0]!.id;
  });

  it('opens a working copy of the built scene', async () => {
    expect(await working()).toMatchObject({ version: 1, dirty: false });
    const fresh = await alice.project();
    expect((await alice.send('get', `/projects/${fresh}/scene`)).status).toBe(404);
  });

  it('applies operations without touching saved versions', async () => {
    const w = await working();
    const r = await patch(w.revision, [add()]);
    expect(r.body).toEqual({ version: 1, revision: w.revision + 1, dirty: true });
    const after = await working();
    expect(after.scene.objects).toHaveLength(1);
    expect(after.scene.objects[0]!.roomId).toBe(after.scene.rooms[0]!.id);
    expect((await alice.send('get', P('/scene?version=1'))).body.scene.objects).toHaveLength(0);
  });

  it('rejects a whole batch when one operation is wrong', async () => {
    const w = await working();
    const r = await patch(w.revision, [add(), { op: 'REMOVE_OBJECT', objectId: id('obj', 9) }]);
    expect([r.status, r.body.code, r.body.fields]).toEqual([422, 'OPERATION_REJECTED', { 'operations.1': 'not_found' }]);
    expect(await working()).toMatchObject({ revision: w.revision, dirty: false });
  });

  it('refuses unknown operations, smuggled fields, foreign catalog items and impossible sizes', async () => {
    const { revision } = await working();
    const object = placeItem('chair', level, [3, 0, 2]);
    const bad = [
      [{ op: 'DROP_DATABASE' }], [{ ...add(), extra: 1 }], [{ op: 'UPDATE_WALL', wallId: id('wall', 1), end: [99, 0] }], [],
      [{ op: 'ADD_OBJECT', object: { ...object, catalogItemId: 'tank' } }],
      [{ op: 'ADD_OBJECT', object: { ...object, dimensions: { ...object.dimensions, width: { value: 40, source: 'user', confidence: 1 } } } }],
      [{ op: 'ADD_OBJECT', object: { ...object, transform: { ...object.transform, position: [1e9, 0, 0] } } }],
      [{ op: 'ADD_OBJECT', object: { ...object, meshId: id('mesh', 1) } }],
      Array.from({ length: 201 }, () => add()),
    ];
    for (const ops of bad) expect((await patch(revision, ops)).status).toBe(422);
    expect((await working()).revision).toBe(revision);
  });

  it('locks optimistically', async () => {
    const { revision } = await working();
    const [a, b] = await Promise.all([patch(revision, [add()]), patch(revision, [add()])]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await working()).scene.objects).toHaveLength(1);
  });

  it('saves named versions, and only when something changed', async () => {
    const w = await working();
    expect((await alice.send('post', P('/versions')).send({ revision: w.revision })).body.code).toBe('NOTHING_TO_SAVE');
    const p = (await patch(w.revision, [add()])).body;
    const v = await alice.send('post', P('/versions')).send({ revision: p.revision, name: 'With chair' });
    expect(v.body).toMatchObject({ version: 2, name: 'With chair', objects: 1, active: true, model: null });
    expect(await working()).toMatchObject({ version: 2, dirty: false, revision: p.revision });
    expect((await alice.send('post', P('/versions')).send({ revision: 1 })).body.code).toBe('REVISION_CONFLICT');
  });

  it('switches between versions', async () => {
    const w = await working();
    const p = (await patch(w.revision, [add()])).body;
    await alice.send('post', P('/versions')).send({ revision: p.revision });
    const back = await alice.send('post', P('/versions/1/restore')).send({ revision: p.revision });
    expect(back.body).toMatchObject({ version: 1, dirty: false });
    expect(back.body.scene.objects).toHaveLength(0);
    expect((await alice.send('post', P('/versions/1/restore')).send({ revision: p.revision })).status).toBe(409);
    const again = await alice.send('post', P('/versions/2/restore')).send({ revision: back.body.revision });
    expect(again.body.scene.objects).toHaveLength(1);
    expect((await alice.send('post', P('/versions/9/restore')).send({ revision: again.body.revision })).status).toBe(404);
    expect((await alice.send('post', P('/versions/abc/restore')).send({ revision: 1 })).status).toBe(422);
  });

  it('exports the version with its furniture', async () => {
    const p = (await patch((await working()).revision, [add()])).body;
    await alice.send('post', P('/versions')).send({ revision: p.revision });
    const { job } = (await alice.send('post', P('/export')).send({})).body;
    expect(job).toMatchObject({ jobType: 'BUILD_MODEL', sceneVersion: 2 });
    const input = await ctx.http().get(`/internal/v1/jobs/${job.id}/inputs/0?attempt=1`).set(INTERNAL).buffer(true).parse((res, cb) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => cb(null, d));
    });
    expect(JSON.parse(input.body).objects).toHaveLength(1);
  });

  it('rebuilding a changed plan keeps unsaved furniture, and an unchanged plan changes nothing', async () => {
    const p = (await patch((await working()).revision, [add()])).body;
    const same = (await alice.send('post', P('/plan/build')).send({ revision: (await alice.send('get', P('/plan'))).body.revision })).body;
    expect(same.scene.version).toBe(1);
    expect(await working()).toMatchObject({ revision: p.revision, dirty: true });
    const wider = { ...geometry, walls: geometry.walls.map((w) => ({ ...w, thickness: 30 })) };
    expect((await build({ geometry: wider })).scene).toMatchObject({ version: 2, objects: 1 });
    const now = await working();
    expect(now).toMatchObject({ version: 2, dirty: false });
    expect(now.scene.objects[0]!.transform.position).toEqual([3, 0, 2]);
    expect(now.scene.walls[0]!.thickness.value).toBe(0.3);
    // A tab still open on the old scene cannot overwrite the new one.
    expect((await patch(p.revision, [add()])).status).toBe(409);
  });

  it('keeps other users out and deletes working copies with the project', async () => {
    const { revision } = await working();
    const bob = await new Client(ctx).register('bob@example.com');
    const tries = [
      bob.send('get', P('/scene')), bob.send('patch', P('/scene')).send({ revision, operations: [add()] }),
      bob.send('post', P('/versions')).send({ revision }), bob.send('post', P('/versions/1/restore')).send({ revision }),
    ];
    for (const t of tries) expect((await t).status).toBe(404);
    await alice.send('delete', P('')).expect(204);
    expect(await ctx.mongo.collection('scenedrafts').countDocuments({})).toBe(0);
  });
});
