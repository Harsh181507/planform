import { DEFAULT_PLAN_SETTINGS } from '@planform/contracts';
import { placeItem } from '@planform/scene-geometry';
import type { SceneDocument } from '@planform/scene-schema';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ENV, type Env } from '../src/config/env';
import { bootApp, Client, inspection, INTERNAL, png, webp, type Ctx } from './helpers';

const id = (k: string, n: number) => `${k}_${String(n).padStart(16, '0')}`;
const wall = (n: number, start: number[], end: number[]) => ({ id: id('wall', n), start, end, thickness: 20, confidence: 0.9, origin: 'detected', confirmed: false });
const geometry = {
  walls: [wall(1, [0, 0], [600, 0]), wall(2, [600, 0], [600, 400]), wall(3, [600, 400], [0, 400]), wall(4, [0, 400], [0, 0])],
  openings: [{ id: id('open', 1), wallId: id('wall', 3), kind: 'door', offset: 300, width: 90, hinge: null, side: null, confidence: 0.9, origin: 'detected', confirmed: false }],
};
const plan = { imageWidth: 800, imageHeight: 600, mode: 'filled', rotationDegrees: 0, geometry, suggestedCalibration: null, warnings: [] };
const calibration = { pointA: [0, 0], pointB: [600, 0], distanceMeters: 6, source: 'user' };
const structure = (s: SceneDocument) => JSON.stringify([s.levels, s.rooms.map(({ category: _, ...r }) => r), s.walls.map(({ materials: _, ...w }) => w), s.openings, s.slabs.map(({ materialId: _, ...b }) => b)]);

describe('design by description', () => {
  let ctx: Ctx, alice: Client, projectId: string;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());

  const P = (path: string) => `/projects/${projectId}${path}`;
  const finish = (jobId: string, result: object) =>
    ctx.http().post(`/internal/v1/jobs/${jobId}/events`).set(INTERNAL).send({ attempt: 1, seq: 1, status: 'COMPLETED', progress: 100, stage: 'x', result });
  const working = async (): Promise<{ version: number; revision: number; dirty: boolean; scene: SceneDocument }> => (await alice.send('get', P('/scene'))).body;
  const ask = async (prompt: string, over: object = {}) => alice.send('post', P('/design')).send({ revision: (await working()).revision, prompt, ...over });
  const apply = async (proposalId: string, variant = 0, revision?: number) => alice.send('post', P('/design/apply')).send({ proposalId, variant, revision: revision ?? (await working()).revision });

  beforeEach(async () => {
    await ctx.reset();
    alice = await new Client(ctx).register('alice@example.com');
    projectId = await alice.project();
    const up = (await alice.upload(projectId, png())).body;
    await finish(up.job.id, { inspection });
    const job = (await alice.send('post', P('/reconstruction')).send({ assetIds: [up.asset.id] })).body;
    await ctx.http().put(`/internal/v1/jobs/${job.id}/outputs/plan.webp?attempt=1`).set(INTERNAL).set('Content-Type', 'application/octet-stream').send(webp);
    await finish(job.id, { plan });
    const p = (await alice.send('get', P('/plan'))).body;
    const saved = (await alice.send('put', P('/plan')).send({ revision: p.revision, geometry, calibration, settings: DEFAULT_PLAN_SETTINGS, labels: [] })).body;
    await alice.send('post', P('/plan/build')).send({ revision: saved.revision });
  });

  it('proposes without changing anything', async () => {
    const before = await working();
    const r = await ask('Make my room luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa.');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ engine: 'rules', refused: [], unclear: [] });
    expect(r.body.variants.length).toBeGreaterThan(1);
    expect(r.body.variants[0].changes.join()).toMatch(/Walls: warm beige/);
    expect(await working()).toEqual(before);
  });

  it('previews, applies after confirmation, and keeps structure byte for byte', async () => {
    const before = await working();
    const p = (await ask('Make my room luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa.')).body;
    const pre = await alice.send('post', P('/design/preview')).send({ proposalId: p.id, variant: 1 });
    expect(pre.status).toBe(200);
    expect(pre.body.scene.objects.map((o: { catalogItemId: string }) => o.catalogItemId)).toContain('sofa-l');
    expect(await working()).toEqual(before);

    const a = await apply(p.id, 1);
    expect([a.status, a.body.version, a.body.dirty]).toEqual([200, 2, false]);
    const after = await working();
    expect(after).toMatchObject({ version: 2, dirty: false, revision: a.body.revision });
    expect(JSON.stringify(after.scene)).toBe(JSON.stringify(pre.body.scene));
    expect(structure(after.scene)).toBe(structure(before.scene));
    expect((await alice.send('get', P('/scene?version=1'))).body.scene).toEqual(before.scene);

    const [d] = (await alice.send('get', P('/design'))).body;
    expect(d).toMatchObject({ version: 2, engine: 'rules', label: p.variants[1].label });
    expect(d.prompt).toMatch(/^Make my room luxurious/);
    expect((await alice.send('get', P('/versions'))).body[0]).toMatchObject({ version: 2, active: true });
  });

  it('refuses structural requests and does the rest', async () => {
    const p = (await ask('Remove the wall on the left. Paint the walls sage.')).body;
    expect(p.refused).toHaveLength(1);
    expect(p.refused[0]).toMatch(/does not move walls/);
    expect(p.variants[0].changes).toEqual(['Walls: sage']);
    const only = (await ask('make the windows bigger')).body;
    expect([only.variants, only.refused.length]).toEqual([[], 1]);
  });

  it('says what it did not understand', async () => {
    const p = (await ask('make it sparkle like a unicorn')).body;
    expect([p.variants.length, p.unclear.length]).toEqual([0, 1]);
  });

  it('keeps unsaved hand edits as their own version', async () => {
    const w = await working();
    await alice.send('patch', P('/scene')).send({ revision: w.revision, operations: [{ op: 'ADD_OBJECT', object: placeItem('plant', w.scene.levels[0]!.id, [1, 0, 1]) }] });
    const p = (await ask('Change the floor to oak')).body;
    expect((await apply(p.id)).body.version).toBe(3);
    expect((await alice.send('get', P('/versions'))).body.map((v: { name: string }) => v.name)).toEqual(['Change the floor to oak', 'Before redesign', 'From plan']);
  });

  it('does not apply to a scene that has moved on', async () => {
    const w = await working();
    const p = (await ask('Change the floor to oak')).body;
    await alice.send('patch', P('/scene')).send({ revision: w.revision, operations: [{ op: 'ADD_OBJECT', object: placeItem('plant', w.scene.levels[0]!.id, [1, 0, 1]) }] });
    const r = await apply(p.id);
    expect([r.status, r.body.code]).toEqual([409, 'PROPOSAL_STALE']);
    expect((await alice.send('post', P('/design/preview')).send({ proposalId: p.id, variant: 0 })).status).toBe(409);
    expect((await ask('x y z', { revision: 999 })).status).toBe(409);
  });

  it('applies a proposal once when confirmed twice at the same time', async () => {
    const p = (await ask('Change the floor to oak')).body, { revision } = await working();
    const r = await Promise.all([apply(p.id, 0, revision), apply(p.id, 0, revision)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await alice.send('get', P('/versions'))).body).toHaveLength(2);
  });

  it('belongs to its owner', async () => {
    const p = (await ask('Change the floor to oak')).body;
    const bob = await new Client(ctx).register('bob@example.com');
    const mine = await bob.project();
    for (const [path, body] of [['', { revision: 1, prompt: 'oak floor' }], ['/preview', { proposalId: p.id, variant: 0 }], ['/apply', { proposalId: p.id, variant: 0, revision: 1 }]] as const) {
      expect((await bob.send('post', P(`/design${path}`)).send(body)).status).toBe(404);
      expect((await bob.send('post', `/projects/${mine}/design${path}`).send(body)).status).toBe(404);
    }
    expect((await bob.send('get', P('/design'))).status).toBe(404);
  });

  it('accepts only what it expects', async () => {
    const { revision } = await working();
    for (const body of [{}, { revision, prompt: '' }, { revision, prompt: 'x'.repeat(601) }, { revision, prompt: 'oak floor', operations: [] }, { revision, prompt: { $ne: 1 } }]) {
      expect((await alice.send('post', P('/design')).send(body)).status).toBe(422);
    }
    expect((await ask('oak floor', { roomId: id('room', 99) })).status).toBe(404);
    const p = (await ask('oak floor')).body;
    expect((await apply(p.id, 5)).status).toBe(404);
    expect((await alice.send('post', P('/design/apply')).send({ proposalId: p.id, variant: 0, revision, operations: [{ op: 'UPDATE_WALL' }] })).status).toBe(422);
  });

  it('goes with the project', async () => {
    const p = (await ask('Change the floor to oak')).body;
    await apply(p.id);
    await alice.send('delete', P('')).send({});
    for (const c of ['designproposals', 'designversions']) expect(await ctx.mongo.collection(c).countDocuments()).toBe(0);
  });

  describe('with a language model on the installation', () => {
    let server: Server, answer: () => { status?: number; text: string }, seen: { url?: string; body: string }[];
    let env: Env;
    beforeAll(async () => {
      server = createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          seen.push({ url: req.url, body });
          const a = answer();
          res.statusCode = a.status ?? 200;
          res.end(a.status ? a.text : JSON.stringify({ choices: [{ message: { content: a.text } }] }));
        });
      });
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      env = ctx.app.get<Env>(ENV);
    });
    beforeEach(() => {
      seen = [];
      Object.assign(env, { DESIGN_LLM_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, DESIGN_LLM_MODEL: 'local', DESIGN_LLM_TIMEOUT_MS: 2000 });
    });
    afterEach(() => { Object.assign(env, { DESIGN_LLM_URL: undefined }); });
    afterAll(() => { server.close(); });
    const intent = (over: object = {}) => JSON.stringify({ actions: [{ kind: 'finish', surface: 'floor', finish: 'walnut', room: null }], keep: [], refused: [], unclear: [], ...over });

    it('uses its intent', async () => {
      answer = () => ({ text: intent() });
      const p = (await ask('something only a model would get')).body;
      expect([p.engine, p.variants[0].changes]).toEqual(['model', ['Floor: walnut']]);
      expect(seen[0]!.url).toBe('/v1/chat/completions');
      expect(seen[0]!.body).not.toContain('alice@example.com');
    });
    it.each([
      ['prose', () => ({ text: 'Sure!' })], ['an error', () => ({ status: 500, text: 'no' })], ['operations', () => ({ text: JSON.stringify([{ op: 'UPDATE_WALL' }]) })],
      ['an unknown item', () => ({ text: intent({ actions: [{ kind: 'add', item: 'tank', count: 1, finish: null, room: null }] }) })], ['too much', () => ({ text: 'x'.repeat(100_000) })],
    ])('falls back to the rules on %s', async (_, a) => {
      answer = a;
      const p = (await ask('Change the floor to oak')).body;
      expect([p.engine, p.variants[0].changes]).toEqual(['rules', ['Floor: light oak']]);
    });
    it('cannot talk its way past a refusal', async () => {
      answer = () => ({ text: intent({ actions: [] }) });
      expect((await ask('Remove the wall between the rooms')).body.refused).toHaveLength(1);
    });
  });
});
