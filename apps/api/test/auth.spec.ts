import { bootApp, Client, ORIGIN, type Ctx } from './helpers';

describe('authentication', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());
  beforeEach(() => ctx.reset());

  const creds = { email: 'a@example.com', password: 'correct horse battery' };

  it('registers, sets an http-only cookie and never returns or stores the password', async () => {
    const r = await new Client(ctx).send('post', '/auth/register').send({ name: 'A', ...creds });
    expect(r.status).toBe(201);
    const cookie = r.headers['set-cookie']![0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(JSON.stringify(r.body)).not.toMatch(/password/i);
    const stored = await ctx.mongo.collection('users').findOne({});
    expect(stored!.passwordHash).toMatch(/^\$argon2id\$/);
    const sessionKeys = await ctx.redis.keys('sess:*');
    expect(sessionKeys).toHaveLength(1);
    expect(sessionKeys[0]).not.toContain(cookie.split(';')[0]!.split('=')[1]);
  });

  it('refuses a second account with the same email in different case', async () => {
    await new Client(ctx).register('a@example.com');
    const r = await new Client(ctx).send('post', '/auth/register').send({ name: 'A', email: 'A@Example.com', password: creds.password });
    expect(r.status).toBe(409);
    expect(r.body.fields.email).toBeDefined();
  });

  it('reports field errors and rejects operators in place of strings', async () => {
    const r = await new Client(ctx).send('post', '/auth/register').send({ name: '', email: 'nope', password: 'short' });
    expect(r.status).toBe(422);
    expect(Object.keys(r.body.fields).sort()).toEqual(['email', 'name', 'password']);
    const injected = await new Client(ctx).send('post', '/auth/login').send({ email: { $ne: null }, password: 'x' });
    expect(injected.status).toBe(422);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    await new Client(ctx).register(creds.email);
    const wrong = await new Client(ctx).send('post', '/auth/login').send({ ...creds, password: 'wrong' });
    const unknown = await new Client(ctx).send('post', '/auth/login').send({ ...creds, email: 'b@example.com' });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body.message).toBe(unknown.body.message);
  });

  it('logout revokes the session on the server', async () => {
    const c = await new Client(ctx).register(creds.email);
    expect((await c.send('get', '/auth/me')).status).toBe(200);
    expect((await c.send('post', '/auth/logout')).status).toBe(204);
    expect((await c.send('get', '/auth/me')).status).toBe(401);
  });

  it('locks an account after repeated failures, even with the right password', async () => {
    await new Client(ctx).register(creds.email);
    for (let i = 0; i < 10; i++) await new Client(ctx).send('post', '/auth/login').send({ ...creds, password: 'wrong' });
    expect((await new Client(ctx).send('post', '/auth/login').send(creds)).status).toBe(429);
  });

  it('rejects state changes without the CSRF header or from another origin', async () => {
    const c = await new Client(ctx).register(creds.email);
    const body = { projectName: 'x', projectType: 'ROOM', sourceType: 'FLOOR_PLAN' };
    const post = () => ctx.http().post('/api/v1/projects').set('Cookie', c.cookie);
    expect((await post().set('Origin', ORIGIN).send(body)).status).toBe(403);
    expect((await post().set('Origin', 'https://evil.example').set('x-planform-csrf', '1').send(body)).status).toBe(403);
    expect((await post().set('x-planform-csrf', '1').send(body)).status).toBe(403);
  });
});
