// Many people at once, against a separate, temporary copy of the stack. The running stack is not touched, but shares the machine.
// Usage: node infra/scripts/load-test.mjs [people=40] [seconds=60] [longest pause in ms=1000]
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const people = Number(process.argv[2] ?? 40), seconds = Number(process.argv[3] ?? 60), pause = Number(process.argv[4] ?? 1000), port = '8191', base = `http://localhost:${port}`;
const env = { ...process.env, COMPOSE_PROJECT_NAME: 'planform-load', HTTP_PORT: port, GRAFANA_PORT: '3391', RATE_LIMIT_FACTOR: '1000' };
const dc = (...a) => execFileSync('docker', ['compose', ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const times = new Map(), bad = new Map();

async function call(who, name, method, path, body) {
  const form = body instanceof FormData, t = performance.now();
  let status = 0, out = null;
  try {
    const r = await fetch(`${base}${path}`, {
      method, body: form ? body : body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
      headers: { origin: base, 'x-planform-csrf': '1', ...(who.cookie ? { cookie: who.cookie } : {}), ...(body && !form ? { 'content-type': 'application/json' } : {}) },
    });
    status = r.status;
    const c = r.headers.getSetCookie()[0];
    if (c) who.cookie = c.split(';')[0];
    const text = await r.text();
    out = r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text;
  } catch (e) { status = e.name; }
  if (!times.has(name)) times.set(name, []);
  times.get(name).push(performance.now() - t);
  if (!(status >= 200 && status < 300)) bad.set(`${name} ${status}${out?.code ? ` ${out.code}` : ''}`, (bad.get(`${name} ${status}${out?.code ? ` ${out.code}` : ''}`) ?? 0) + 1);
  return out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, s) => { for (let i = 0; i < s * 4; i++) { const v = await f(); if (v) return v; await sleep(250); } throw new Error('timed out'); };

try {
  dc('up', '-d', '--no-build', '--wait', 'mongo', 'redis', 'api', 'web', 'nginx', 'recon-worker');
  const file = readFileSync('e2e/fixtures/two-bed.dxf'), users = [];
  console.log(`preparing ${people} people with a built home each`);
  const t0 = performance.now();
  for (let i = 0; i < people; i++) {
    const who = { cookie: '' };
    await call(who, 'register', 'POST', '/api/v1/auth/register', { name: 'Load', email: `load-${randomUUID()}@example.com`, password: randomUUID() });
    who.p = (await call(who, 'create project', 'POST', '/api/v1/projects', { projectName: 'Home', projectType: 'APARTMENT', sourceType: 'FLOOR_PLAN' })).id;
    const f = new FormData();
    f.append('file', new Blob([file]), 'two-bed.dxf');
    const up = await call(who, 'upload', 'POST', `/api/v1/projects/${who.p}/uploads`, f);
    who.asset = up.asset.id;
    who.job = up.job.id;
    users.push(who);
  }
  const jobDone = (who, id) => until(async () => (await call(who, 'poll job', 'GET', `/api/v1/jobs/${id}`))?.status === 'COMPLETED', 240);
  await Promise.all(users.map((w) => jobDone(w, w.job)));
  await Promise.all(users.map(async (w) => { w.job = (await call(w, 'read plan', 'POST', `/api/v1/projects/${w.p}/reconstruction`, { assetIds: [w.asset] })).id; await jobDone(w, w.job); }));
  await Promise.all(users.map(async (w) => { const p = await call(w, 'open plan', 'GET', `/api/v1/projects/${w.p}/plan`); await call(w, 'build', 'POST', `/api/v1/projects/${w.p}/plan/build`, { revision: p.revision }); }));
  await Promise.all(users.map((w) => until(async () => (await call(w, 'versions', 'GET', `/api/v1/projects/${w.p}/versions`))?.[0]?.model, 240)));
  console.log(`${people * 3} jobs through one worker container in ${((performance.now() - t0) / 1000).toFixed(0)} s`);

  times.clear();
  console.log(`${people} people working for ${seconds} s, each pausing up to ${pause} ms between actions`);
  const end = performance.now() + seconds * 1000;
  let n = 0;
  await Promise.all(users.map(async (w, k) => {
    await sleep((k / people) * 1000);
    while (performance.now() < end) {
      const x = Math.random();
      if (x < 0.25) await call(w, 'list projects', 'GET', '/api/v1/projects?page=1&pageSize=20');
      else if (x < 0.45) w.s = await call(w, 'open scene', 'GET', `/api/v1/projects/${w.p}/scene`);
      else if (x < 0.75) {
        w.s ??= await call(w, 'open scene', 'GET', `/api/v1/projects/${w.p}/scene`);
        const r = await call(w, 'edit scene', 'PATCH', `/api/v1/projects/${w.p}/scene`, {
          revision: w.s.revision,
          operations: [{ op: 'UPDATE_LIGHTING', light: { id: 'light_000000000000sun0', layer: 'decorative', name: 'Sun', kind: 'sun', color: '#ffffff', intensity: Math.random() * 3, position: [-0.45, 1, 0.55], target: null, castShadow: true } }],
        });
        if (r?.revision) w.s.revision = r.revision; else w.s = null;
      } else if (x < 0.85) await call(w, 'page', 'GET', '/dashboard');
      else if (x < 0.95) await call(w, 'project', 'GET', `/api/v1/projects/${w.p}`);
      else if (x < 0.98) await call(w, 'who am I', 'GET', '/api/v1/auth/me');
      else { w.s = await call(w, 'open scene', 'GET', `/api/v1/projects/${w.p}/scene`); await call(w, 'design', 'POST', `/api/v1/projects/${w.p}/design`, { revision: w.s.revision, prompt: 'Make it scandinavian and furnish as a living room', roomId: w.s.scene.rooms[0].id }); }
      n++;
      await sleep(Math.random() * pause);
    }
  }));
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(0);
  console.log(`\n${n} actions, ${(n / seconds).toFixed(0)} per second\n${'action'.padEnd(18)}${'count'.padStart(7)}${'half'.padStart(8)}${'95%'.padStart(8)}${'99%'.padStart(8)}${'worst'.padStart(8)}   ms`);
  for (const [k, v] of [...times].sort((a, b) => b[1].length - a[1].length)) {
    v.sort((a, b) => a - b);
    console.log(`${k.padEnd(18)}${String(v.length).padStart(7)}${q(v, 0.5).padStart(8)}${q(v, 0.95).padStart(8)}${q(v, 0.99).padStart(8)}${q(v, 1).padStart(8)}`);
  }
  console.log(bad.size ? `\nnot successful: ${JSON.stringify(Object.fromEntries(bad))}` : '\nnothing failed');
  console.log(execFileSync('docker', ['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}']).toString().split('\n').filter((l) => l.startsWith('planform-load')).join('\n'));
  if (bad.size) process.exitCode = 1;
} catch (e) {
  console.error(e.message, e.stderr?.toString() ?? '', JSON.stringify(Object.fromEntries(bad)));
  process.exitCode = 1;
} finally {
  dc('down', '-v', '--remove-orphans');
}
