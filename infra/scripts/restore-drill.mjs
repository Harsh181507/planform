// Restores the newest backup into a separate, temporary copy of the stack and checks it. The running stack is not touched.
// Usage: node infra/scripts/restore-drill.mjs [backups/<stamp>]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const dir = process.argv[2] ?? (() => {
  const all = existsSync('backups') ? readdirSync('backups').filter((x) => /^20.*Z$/.test(x)).sort() : [];
  if (!all.length) throw new Error('No backup found. Make one: bash infra/scripts/backup.sh');
  return `backups/${all.at(-1)}`;
})();
const port = '8190', base = `http://localhost:${port}`;
const env = { ...process.env, COMPOSE_PROJECT_NAME: 'planform-drill', HTTP_PORT: port, GRAFANA_PORT: '3390', MSYS_NO_PATHCONV: '1' };
const run = (cmd, args, input) => execFileSync(cmd, args, { env, input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString();
const dc = (args, input) => run('docker', ['compose', ...args], input);
const bash = process.platform === 'win32' ? (process.env.BASH_PATH ?? 'C:/Program Files/Git/bin/bash.exe') : 'bash';
const pass = (m) => console.log(`pass  ${m}`);

try {
  dc(['up', '-d', '--no-build', '--wait', 'mongo', 'redis', 'api', 'web', 'nginx']);
  const started = Date.now();
  run(bash, ['infra/scripts/restore.sh', dir, '--yes']);
  pass(`${dir} restored into an empty copy in ${((Date.now() - started) / 1000).toFixed(0)} s`);

  const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
  const report = JSON.parse(dc(['exec', '-T', 'api', 'node', '-'], `
    const mongoose = require('mongoose'), { createHash } = require('crypto'), fs = require('fs'), path = require('path');
    (async () => {
      await mongoose.connect(process.env.MONGO_URL);
      const d = mongoose.connection.db, counts = {}, bad = [];
      let files = 0;
      for (const c of await d.listCollections().toArray()) counts[c.name] = await d.collection(c.name).countDocuments();
      const at = (p) => path.join('/data/storage', p);
      for (const a of await d.collection('assets').find().toArray()) {
        files++;
        try { if (createHash('sha256').update(fs.readFileSync(at(a.storagePath))).digest('hex') !== a.sha256) bad.push('changed ' + a._id); } catch { bad.push('missing ' + a._id); }
      }
      for (const e of await d.collection('exports').find().toArray()) { files++; if (!fs.existsSync(at(e.storagePath))) bad.push('missing export ' + e._id); }
      const indexes = {};
      for (const c of Object.keys(counts)) indexes[c] = (await d.collection(c).indexes()).length;
      const u = await d.collection('users').findOne({}, { sort: { _id: 1 } });
      const owner = await d.collection('projects').aggregate([{ $match: { deletedAt: null } }, { $group: { _id: '$userId', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 1 }]).toArray();
      const who = owner[0] ? await d.collection('users').findOne({ _id: owner[0]._id }) : u;
      console.log(JSON.stringify({ counts, bad, files, email: who && who.email, projects: owner[0] ? owner[0].n : 0 }));
      process.exit(0);
    })().catch((e) => { console.error(e.message); process.exit(1); });`));
  // Written to while the dump ran: between the two counts is right. Expiring collections may shrink on their own.
  const expiring = new Set(['designproposals', 'errorevents']);
  for (const c of Object.keys(manifest.after)) {
    const lo = Math.min(manifest.before[c] ?? 0, manifest.after[c]), hi = Math.max(manifest.before[c] ?? 0, manifest.after[c]), n = report.counts[c] ?? 0;
    if ((n < lo && !expiring.has(c)) || n > hi) throw new Error(`${c}: ${n} documents, expected ${lo} to ${hi}`);
  }
  pass(`all ${Object.keys(manifest.after).length} collections have their documents`);
  if (report.bad.length) throw new Error(`files: ${report.bad.slice(0, 5).join(', ')}`);
  pass(`all ${report.files} recorded files exist, originals with the right checksum`);

  if (report.email) {
    const password = /New password: (\S+)/.exec(dc(['exec', '-T', 'api', 'node', 'dist/cli.js', 'reset-password', report.email]))[1];
    const call = (path, cookie, body) => fetch(`${base}/api/v1${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { origin: base, 'x-planform-csrf': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
    const login = await call('/auth/login', null, { email: report.email, password });
    if (login.status !== 200) throw new Error(`sign-in answered ${login.status}`);
    const list = await (await call('/projects', login.headers.getSetCookie()[0].split(';')[0])).json();
    if (list.total !== report.projects) throw new Error(`${list.total} projects, expected ${report.projects}`);
    pass(`a restored person can sign in and sees ${list.total} projects`);
  }
  const fresh = await fetch(`${base}/api/v1/auth/register`, { method: 'POST', headers: { origin: base, 'x-planform-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Drill', email: `drill-${randomUUID()}@example.com`, password: randomUUID() }) });
  if (fresh.status !== 201) throw new Error(`registering answered ${fresh.status}`);
  pass('the restored copy accepts new accounts');
} catch (e) {
  console.error(`FAIL  ${e.message}\n${e.stderr ?? ''}`);
  process.exitCode = 1;
} finally {
  dc(['down', '-v', '--remove-orphans']);
}
