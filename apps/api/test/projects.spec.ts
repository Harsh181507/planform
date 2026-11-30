import { bootApp, Client, png, type Ctx } from './helpers';

describe('projects and uploads', () => {
  let ctx: Ctx, alice: Client, bob: Client;
  beforeAll(async () => { ctx = await bootApp(); });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await ctx.reset();
    alice = await new Client(ctx).register('alice@example.com');
    bob = await new Client(ctx).register('bob@example.com');
  });

  it('needs a session', async () => {
    expect((await new Client(ctx).send('get', '/projects')).status).toBe(401);
  });

  it('creates, renames, pages and searches', async () => {
    for (let i = 0; i < 5; i++) await alice.project();
    const id = await alice.project();
    await alice.send('patch', `/projects/${id}`).send({ projectName: 'Lake (house)' }).expect(200);
    const page = await alice.send('get', '/projects?page=2&pageSize=4');
    expect(page.body).toMatchObject({ total: 6, page: 2 });
    expect(page.body.items).toHaveLength(2);
    const found = await alice.send('get', `/projects?q=${encodeURIComponent('(HOUSE')}`);
    expect(found.body.items.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await alice.send('get', '/projects?pageSize=5000')).status).toBe(422);
    expect((await alice.send('patch', `/projects/${id}`).send({ userId: 'x' })).status).toBe(422);
  });

  it('hides every route of another user behind 404', async () => {
    const id = await alice.project();
    const { asset, job } = (await alice.upload(id, png())).body;
    const tries = [
      bob.send('get', `/projects/${id}`), bob.send('patch', `/projects/${id}`).send({ projectName: 'x' }), bob.send('delete', `/projects/${id}`),
      bob.send('get', `/projects/${id}/assets`), bob.send('get', `/projects/${id}/jobs`), bob.send('get', `/projects/${id}/events`),
      bob.send('get', `/projects/${id}/assets/${asset.id}/original`), bob.send('delete', `/projects/${id}/assets/${asset.id}`),
      bob.upload(id, png('b')), bob.send('get', `/jobs/${job.id}`), bob.send('post', `/jobs/${job.id}/cancel`), bob.send('post', `/jobs/${job.id}/retry`),
    ];
    for (const t of tries) expect((await t).status).toBe(404);
    const own = await bob.project();
    expect((await bob.send('get', `/projects/${own}/assets/${asset.id}/original`)).status).toBe(404);
  });

  it('stores an upload under a server-generated name and queues inspection', async () => {
    const id = await alice.project();
    const r = await alice.upload(id, png(), '../../../etc/passwd.png');
    expect(r.status).toBe(201);
    expect(r.body.asset).toMatchObject({ originalName: 'passwd.png', mimeType: 'image/png', status: 'PENDING_INSPECTION' });
    expect(r.body.job).toMatchObject({ status: 'QUEUED', jobType: 'INGEST_ASSET' });
    expect(JSON.stringify(r.body)).not.toMatch(/storagePath|sha256/);
    expect((await alice.send('get', `/projects/${id}`)).body.status).toBe('PROCESSING');
    const file = await alice.send('get', `/projects/${id}/assets/${r.body.asset.id}/original`);
    expect(file.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'content-type': 'image/png' });
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(Buffer.compare(file.body, png())).toBe(0);
  });

  it.each([
    ['HTML labelled as PNG', Buffer.from('<script>alert(1)</script>'), /not PNG/],
    ['a DWG drawing', Buffer.from('AC1032\0\0\0\0'), /DXF/],
    ['a HEIC photo', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1'), /JPEG/],
    ['an empty file', Buffer.alloc(0), /not PNG/],
  ])('rejects %s by content', async (_n, data, message) => {
    const id = await alice.project();
    const before = ctx.storedFiles().length;
    const r = await alice.upload(id, data);
    expect(r.status).toBe(415);
    expect(r.body.message).toMatch(message);
    expect(ctx.storedFiles()).toHaveLength(before);
  });

  it('accepts DXF and PDF for plans but not for photos', async () => {
    const plan = await alice.project(), photos = await alice.project('ROOM_PHOTOS');
    const dxf = Buffer.from('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n');
    const pdf = Buffer.from('%PDF-1.7\n');
    expect((await alice.upload(plan, dxf, 'a.dxf', 'application/octet-stream')).status).toBe(201);
    expect((await alice.upload(plan, pdf, 'a.pdf')).status).toBe(201);
    expect((await alice.upload(photos, dxf, 'a.dxf')).status).toBe(415);
  });

  it('rejects oversized files and keeps nothing on disk', async () => {
    const id = await alice.project();
    const before = ctx.storedFiles().length;
    const r = await alice.upload(id, Buffer.concat([png(), Buffer.alloc(1024 * 1024)]));
    expect(r.status).toBe(413);
    expect(ctx.storedFiles()).toHaveLength(before);
  });

  it('rejects duplicates, extra files, wrong fields and non-multipart bodies', async () => {
    const id = await alice.project();
    await alice.upload(id, png());
    expect((await alice.upload(id, png(), 'again.png')).body.code).toBe('DUPLICATE_FILE');
    const two = await alice.upload(id, png('1')).attach('file', png('2'), 'b.png');
    expect(two.status).toBe(400);
    const field = await alice.send('post', `/projects/${id}/uploads`).attach('other', png('3'), 'b.png');
    expect(field.status).toBe(400);
    const json = await alice.send('post', `/projects/${id}/uploads`).send({ file: 'x' });
    expect(json.status).toBe(400);
  });

  it('deleting a file or a project removes its bytes', async () => {
    const id = await alice.project();
    const before = ctx.storedFiles().length;
    const { asset } = (await alice.upload(id, png())).body;
    expect(ctx.storedFiles()).toHaveLength(before + 1);
    await alice.send('delete', `/projects/${id}/assets/${asset.id}`).expect(204);
    expect(ctx.storedFiles()).toHaveLength(before);
    expect((await alice.send('get', `/projects/${id}`)).body.status).toBe('DRAFT');
    await alice.upload(id, png());
    await alice.send('delete', `/projects/${id}`).expect(204);
    expect(ctx.storedFiles()).toHaveLength(before);
    expect((await alice.send('get', `/projects/${id}`)).status).toBe(404);
  });

  it('treats malformed ids as missing', async () => {
    expect((await alice.send('get', '/projects/not-an-id')).status).toBe(404);
  });
});
