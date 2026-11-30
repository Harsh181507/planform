import { MetricsService } from '../src/metrics/metrics.service';
import { ErrorTracker, scrub } from '../src/metrics/error-tracker';
import { HealthGauges, WORKERS_KEY } from '../src/system/health.gauges';
import { ProjectsService } from '../src/projects/projects.service';
import { ENV, type Env } from '../src/config/env';
import { Storage } from '../src/storage/storage';
import { bootApp, Client, inspection, INTERNAL, png, type Ctx } from './helpers';

const PASSWORD = 'correct horse battery';

describe('operations', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());
  const text = async () => {
    // Past the short cache.
    Object.assign(ctx.app.get(HealthGauges), { at: 0 });
    return ctx.app.get(HealthGauges).render();
  };
  const login = async (email: string, password = PASSWORD, agent = 'Mozilla/5.0 (Windows NT 10.0) Firefox/140.0') => {
    const c = new Client(ctx), r = await c.send('post', '/auth/login').set('User-Agent', agent).send({ email, password });
    if (r.status === 200) c.cookie = r.headers['set-cookie']![0]!.split(';')[0]!;
    return { c, status: r.status };
  };

  describe('metrics', () => {
    it('counts requests by route template, never by id', async () => {
      const c = await new Client(ctx).register('a@example.com'), id = await c.project();
      await c.send('get', `/projects/${id}`);
      await c.send('get', '/projects/ffffffffffffffffffffffff');
      const t = await text();
      expect(t).toMatch(/planform_http_request_seconds_count\{method="GET",route="\/api\/v1\/projects\/:id",status="2xx"\} \d/);
      expect(t).toMatch(/route="\/api\/v1\/projects\/:id",status="4xx"/);
      expect(t).not.toContain(id);
      expect(t).not.toContain('a@example.com');
    });
    it('puts unknown paths together, so a scanner cannot create series', async () => {
      for (const p of ['/wp-admin', '/x/y/z', '/.env']) await ctx.http().get(p);
      const t = await text();
      expect(t).toMatch(/route="unmatched"/);
      expect(t).not.toMatch(/wp-admin|\.env/);
    });
    it('reports dependencies, queues, workers and disk', async () => {
      await ctx.redis.zadd(WORKERS_KEY, Date.now() / 1000, 'recon@host:1', Date.now() / 1000 - 500, 'recon@gone:1', Date.now() / 1000, 'photo@host:2');
      const t = await text();
      expect(t).toMatch(/planform_dependency_up\{name="mongo"\} 1/);
      expect(t).toMatch(/planform_dependency_up\{name="redis"\} 1/);
      expect(t).toMatch(/planform_workers_online\{queue="photo"\} 1/);
      expect(t).toMatch(/planform_queue_jobs\{queue="photo",state="waiting"\} 0/);
      expect(t).toMatch(/planform_storage_bytes\{part="free"\} \d/);
      expect(t).toMatch(/planform_redis_memory_bytes \d/);
    });
    it('times jobs and names failures', async () => {
      const c = await new Client(ctx).register('a@example.com'), id = await c.project();
      const send = (job: string, seq: number, over: object) => ctx.http().post(`/internal/v1/jobs/${job}/events`).set(INTERNAL).send({ attempt: 1, seq, progress: 10, stage: 'x', ...over });
      const a = (await c.upload(id, png())).body.job.id;
      await send(a, 1, { status: 'ANALYZING' });
      await send(a, 2, { status: 'COMPLETED', progress: 100, result: { inspection } });
      const t = await text();
      expect(t).toMatch(/planform_jobs_finished_total\{type="INGEST_ASSET",status="COMPLETED",code=""\} 1/);
      expect(t).toMatch(/planform_jobs_ended_total\{type="INGEST_ASSET",status="COMPLETED"\} 1/);
      expect(t).toMatch(/planform_jobs_ended_total\{type="VECTORIZE_PLAN",status="FAILED"\} 0/);
      expect(t).toMatch(/planform_job_seconds_count\{type="INGEST_ASSET",part="processing"\} 1/);
      expect(t).toMatch(/planform_job_seconds_count\{type="INGEST_ASSET",part="waiting"\} 1/);
    });
    it('is not reachable through the application port', async () => {
      expect((await ctx.http().get('/metrics')).status).toBe(404);
      expect((await ctx.http().get('/api/v1/metrics')).status).toBe(404);
    });
  });

  describe('error tracking', () => {
    const errors = () => ctx.app.get(ErrorTracker).list();
    const report = (body: object) => new Client(ctx).send('post', '/client-errors').send(body);

    it('groups the same error and keeps what identifies people out', async () => {
      for (const n of [1, 2, 3]) await report({ message: `Cannot read ${n} of anna@example.com`, stack: `Error\n    at draw (app.js?token=secret:${n}:1)`, path: '/projects/0123456789abcdef01234567?x=1' });
      const list = await errors();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ source: 'browser', count: 3, where: '/projects/<id>' });
      expect(JSON.stringify(list)).not.toMatch(/anna|secret/);
      expect(scrub('GET /a?b=c')).toBe('GET /a');
    });
    it('accepts only what it expects, and limits how much', async () => {
      expect((await report({})).status).toBe(422);
      expect((await report({ message: 'x', extra: 1 })).status).toBe(422);
      expect((await report({ message: 'x'.repeat(5000) })).status).toBe(422);
      let last = 0;
      for (let i = 0; i < 25; i++) last = (await report({ message: 'again' })).status;
      expect(last).toBe(429);
    });
    it('records server errors without showing them', async () => {
      const c = await new Client(ctx).register('a@example.com');
      const spy = jest.spyOn(ctx.app.get(ProjectsService), 'list').mockRejectedValueOnce(new Error('boom in /secret/path'));
      const r = await c.send('get', '/projects');
      spy.mockRestore();
      expect(r.status).toBe(500);
      expect(JSON.stringify(r.body)).not.toMatch(/boom|secret/);
      await new Promise((ok) => setTimeout(ok, 100));
      expect((await errors())[0]).toMatchObject({ source: 'api', message: 'boom in /secret/path', requestId: r.body.requestId });
    });
  });

  describe('sessions', () => {
    it('are listed with a device, and one or all others can be ended', async () => {
      const me = await new Client(ctx).register('a@example.com');
      const { c: phone } = await login('a@example.com', PASSWORD, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1');
      const { c: other } = await login('a@example.com');
      const list = (await me.send('get', '/account/sessions')).body;
      expect(list).toHaveLength(3);
      expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
      const p = list.find((s: { device: string }) => /iPhone/.test(s.device));
      expect((await me.send('delete', `/account/sessions/${p.id}`)).status).toBe(204);
      expect((await phone.send('get', '/auth/me')).status).toBe(401);
      expect((await me.send('post', '/account/sessions/end-others')).status).toBe(204);
      expect((await other.send('get', '/auth/me')).status).toBe(401);
      expect((await me.send('get', '/auth/me')).status).toBe(200);
    });
    it('of someone else cannot be ended', async () => {
      const a = await new Client(ctx).register('a@example.com'), b = await new Client(ctx).register('b@example.com');
      const [s] = (await a.send('get', '/account/sessions')).body;
      await b.send('delete', `/account/sessions/${s.id}`);
      expect((await a.send('get', '/auth/me')).status).toBe(200);
    });
    it('do not come back after they are ended while in use', async () => {
      const a = await new Client(ctx).register('a@example.com');
      const [key] = await ctx.redis.keys('sess:*');
      await ctx.redis.set(key!, JSON.stringify({ ...JSON.parse((await ctx.redis.get(key!))!), lastSeenAt: 0 }));
      await Promise.all([...Array.from({ length: 10 }, () => a.send('get', '/auth/me')), a.send('post', '/auth/logout')]);
      expect((await a.send('get', '/auth/me')).status).toBe(401);
    });
  });

  describe('password', () => {
    it('changes with the old one, ends other sessions and keeps this browser in', async () => {
      const me = await new Client(ctx).register('a@example.com'), { c: other } = await login('a@example.com');
      const r = await me.send('post', '/account/password').send({ currentPassword: PASSWORD, newPassword: 'another good password' });
      expect(r.status).toBe(204);
      const old = me.cookie;
      me.cookie = r.headers['set-cookie']![0]!.split(';')[0]!;
      expect(me.cookie).not.toBe(old);
      expect((await me.send('get', '/auth/me')).status).toBe(200);
      expect((await other.send('get', '/auth/me')).status).toBe(401);
      expect((await login('a@example.com')).status).toBe(401);
      expect((await login('a@example.com', 'another good password')).status).toBe(200);
    });
    it('cannot be guessed from a stolen session', async () => {
      const me = await new Client(ctx).register('a@example.com');
      const guess = (p: string) => me.send('post', '/account/password').send({ currentPassword: p, newPassword: 'another good password' });
      for (let i = 0; i < 10; i++) expect((await guess(`wrong ${i}`)).status).toBe(422);
      expect((await guess(PASSWORD)).status).toBe(429);
    });
    it('follows the same rules as at registration', async () => {
      const me = await new Client(ctx).register('a@example.com');
      expect((await me.send('post', '/account/password').send({ currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(422);
    });
  });

  describe('account', () => {
    it('is deleted with its projects and files, and nobody else is touched', async () => {
      const a = await new Client(ctx).register('a@example.com'), b = await new Client(ctx).register('b@example.com');
      await a.upload(await a.project(), png());
      await b.upload(await b.project(), png());
      const before = ctx.storedFiles().length;
      expect((await a.send('post', '/account/delete').send({ password: 'wrong' })).status).toBe(422);
      expect((await a.send('post', '/account/delete').send({ password: PASSWORD })).status).toBe(204);
      expect((await a.send('get', '/auth/me')).status).toBe(401);
      expect((await login('a@example.com')).status).toBe(401);
      expect(ctx.storedFiles()).toHaveLength(before - 1);
      expect(await ctx.mongo.collection('users').countDocuments()).toBe(1);
      expect(await ctx.mongo.collection('assets').countDocuments()).toBe(1);
      expect((await b.send('get', '/projects')).body.total).toBe(1);
      // The address is free again.
      expect((await new Client(ctx).send('post', '/auth/register').send({ name: 'A', email: 'a@example.com', password: PASSWORD })).status).toBe(201);
    });
  });

  it('refuses uploads before the disk is full, and says so', async () => {
    const a = await new Client(ctx).register('a@example.com'), id = await a.project();
    const env = ctx.app.get<Env>(ENV), min = env.MIN_FREE_DISK_MB;
    const files = ctx.storedFiles().length;
    const { total } = await ctx.app.get(Storage).space();
    Object.assign(env, { MIN_FREE_DISK_MB: total / 1024 / 1024 + 1 });
    const r = await a.upload(id, png());
    Object.assign(env, { MIN_FREE_DISK_MB: min });
    expect([r.status, r.body.code]).toEqual([507, 'SERVER_FULL']);
    expect(ctx.storedFiles()).toHaveLength(files);
    expect((await a.upload(id, png())).status).toBe(201);
  });

  it('counts sign-in outcomes', async () => {
    await new Client(ctx).register('a@example.com');
    await login('a@example.com');
    await login('a@example.com', 'wrong');
    const t = await ctx.app.get(MetricsService).registry.metrics();
    expect(t).toMatch(/planform_logins_total\{outcome="ok"\} \d/);
    expect(t).toMatch(/planform_logins_total\{outcome="refused"\} \d/);
  });
});
