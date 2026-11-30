import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, constants, mkdir, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Storage, TooLargeError, type TempFile } from './storage';

const HEAD_BYTES = 4096;
const KEY = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)?)*$/;

export class LocalStorage extends Storage {
  private readonly tmp: string;
  constructor(private readonly root: string) {
    super();
    this.tmp = join(root, 'tmp');
  }

  /** The pattern already excludes dots-only segments. The containment check is a second, independent barrier. */
  private path(key: string): string {
    const p = resolve(this.root, key);
    if (!KEY.test(key) || !p.startsWith(resolve(this.root) + sep)) throw new Error('invalid storage key');
    return p;
  }

  async writeTemp(source: Readable, maxBytes: number): Promise<TempFile> {
    await mkdir(this.tmp, { recursive: true });
    const path = join(this.tmp, randomUUID());
    const hash = createHash('sha256');
    const head: Buffer[] = [];
    let headLen = 0, size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        if (size > maxBytes) return cb(new TooLargeError());
        hash.update(chunk);
        if (headLen < HEAD_BYTES) {
          const part = chunk.subarray(0, HEAD_BYTES - headLen);
          head.push(Buffer.from(part));
          headLen += part.length;
        }
        cb(null, chunk);
      },
    });
    try {
      await pipeline(source, meter, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    } catch (e) {
      await rm(path, { force: true });
      throw e;
    }
    return { path, size, sha256: hash.digest('hex'), head: Buffer.concat(head) };
  }

  async discardTemp(temp: TempFile) {
    await rm(temp.path, { force: true });
  }

  async commit(temp: TempFile, key: string) {
    const dest = this.path(key);
    await mkdir(dirname(dest), { recursive: true });
    const h = await open(temp.path, 'r+');
    try { await h.sync(); } finally { await h.close(); }
    await rename(temp.path, dest);
  }

  async move(from: string, to: string) {
    const dest = this.path(to);
    await mkdir(dirname(dest), { recursive: true });
    await rename(this.path(from), dest);
  }

  async open(key: string) {
    const p = this.path(key);
    const { size } = await stat(p);
    return { stream: createReadStream(p), size };
  }

  async exists(key: string) {
    return access(this.path(key)).then(() => true, () => false);
  }

  async remove(key: string) {
    await rm(this.path(key), { recursive: true, force: true, maxRetries: 3 });
  }

  async space() {
    await mkdir(this.root, { recursive: true });
    const s = await statfs(this.root);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  }

  async checkWritable() {
    await mkdir(this.tmp, { recursive: true });
    await access(this.tmp, constants.W_OK);
  }

  async cleanTemp(olderThanMs: number) {
    const cutoff = Date.now() - olderThanMs;
    let n = 0;
    for (const name of await readdir(this.tmp).catch(() => [] as string[])) {
      const p = join(this.tmp, name);
      const s = await stat(p).catch(() => null);
      if (s && s.mtimeMs < cutoff) {
        await rm(p, { force: true });
        n++;
      }
    }
    return n;
  }
}
