// Breaks the running local stack on purpose and checks that it recovers. Local use only.
// Usage: node infra/scripts/chaos-check.mjs   (stack must be up; creates and deletes one project)
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).map((l) => l.split(/=(.*)/s).slice(0, 2)));
const base = `http://localhost:${env.HTTP_PORT || 8080}`;
const dc = (...a) => execFileSync('docker', ['compose', ...a], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = '';

async function call(method, path, body) {
  const form = body instanceof FormData;
  const res = await fetch(`${base}/api/v1${path}`, {
    method, body: form ? body : body && JSON.stringify(body),
    headers: { origin: base, 'x-planform-csrf': '1', cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) },
  });
  cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
  const text = await res.text();
  return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
}

/** Grey PNG with random rows, so decoding and measuring takes a few seconds. */
function png(w, h) {
  const chunk = (tag, data) => {
    const b = Buffer.concat([Buffer.from(tag), data]), out = Buffer.alloc(b.length + 8);
    out.writeUInt32BE(data.length, 0);
    b.copy(out, 4);
    out.writeUInt32BE(crc32(b), b.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) raw.fill((y * 37) % 256, y * (w + 1) + 1, (y + 1) * (w + 1));
  Buffer.from(randomUUID()).copy(raw, 1);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function upload(id, w = 900, h = 900) {
  const f = new FormData();
  f.append('file', new Blob([png(w, h)]), 'x.png');
  return call('POST', `/projects/${id}/uploads`, f);
}
async function waitFor(jobId, test, seconds, what) {
  for (let i = 0; i < seconds * 10; i++) {
    const { body } = await call('GET', `/jobs/${jobId}`);
    if (test(body)) return body;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
}
const done = (j) => j.status === 'COMPLETED';
const pass = (m) => console.log(`pass  ${m}`);

await call('POST', '/auth/register', { name: 'Chaos', email: `chaos-${randomUUID()}@example.com`, password: randomUUID() });
const { body: project } = await call('POST', '/projects', { projectName: 'Chaos', projectType: 'OTHER', sourceType: 'FLOOR_PLAN' });
try {
  dc('stop', 'recon-worker');
  const queued = (await upload(project.id)).body.job;
  await sleep(1500);
  if ((await call('GET', `/jobs/${queued.id}`)).body.status !== 'QUEUED') throw new Error('expected QUEUED without a worker');
  dc('start', 'recon-worker');
  await waitFor(queued.id, done, 60, 'queued job after worker start');
  pass('a job uploaded while no worker was running completes when one starts');

  const big = (await upload(project.id, 8500, 8500)).body.job;
  await waitFor(big.id, (j) => j.status === 'ANALYZING', 30, 'job to start');
  dc('kill', '-s', 'SIGKILL', 'recon-worker');
  dc('up', '-d', 'recon-worker');
  const after = await waitFor(big.id, done, 180, 'recovery after SIGKILL');
  if (after.retryCount < 1) throw new Error('worker was not killed mid-job, so nothing was proven');
  pass(`a job whose worker was killed mid-run completes on retry ${after.retryCount}`);

  const run = (await upload(project.id, 8400, 8400)).body.job;
  await waitFor(run.id, (j) => j.status === 'ANALYZING', 30, 'job to start');
  await call('POST', `/jobs/${run.id}/cancel`);
  await sleep(8000);
  if ((await call('GET', `/jobs/${run.id}`)).body.status !== 'CANCELLED') throw new Error('cancel did not stick');
  const procs = dc('exec', '-T', 'recon-worker', 'sh', '-c', 'grep -al tasks[.]child /proc/[0-9]*/cmdline 2>/dev/null | wc -l');
  if (Number(procs) > 0) throw new Error(`child still running (${procs.trim()})`);
  pass('cancelling a running job sticks and stops its child process');

  dc('restart', 'redis');
  await sleep(6000);
  if ((await call('GET', '/auth/me')).status !== 200) throw new Error('session lost after Redis restart');
  const again = (await upload(project.id, 901, 901)).body.job;
  await waitFor(again.id, done, 90, 'job after Redis restart');
  pass('sessions and processing survive a Redis restart');

  dc('restart', 'api');
  for (let i = 0; i < 60 && (await call('GET', '/auth/me')).status !== 200; i++) await sleep(500);
  const last = (await upload(project.id, 902, 902)).body.job;
  await waitFor(last.id, done, 60, 'job after API restart');
  pass('processing continues after an API restart');
} finally {
  dc('up', '-d');
  await call('DELETE', `/projects/${project.id}`);
}
