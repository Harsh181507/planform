import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { canTransition } from '@planform/contracts';
import { cleanName, detectType } from '../src/assets/signature';
import { loadEnv } from '../src/config/env';
import { LocalStorage } from '../src/storage/local-storage';

describe('local storage', () => {
  const root = mkdtempSync(join(tmpdir(), 'planform-unit-'));
  const s = new LocalStorage(root);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each(['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a//b', 'a/..', 'a\\..\\b', '', 'a/b\0', '.env'])('refuses key %j', async (key) => {
    await expect(s.open(key)).rejects.toThrow('invalid storage key');
    await expect(s.remove(key)).rejects.toThrow('invalid storage key');
  });

  it('commits a temp file and enforces the limit', async () => {
    const t = await s.writeTemp(Readable.from([Buffer.from('hello')]), 10);
    expect(t.sha256).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
    await s.commit(t, 'projects/p/a/original.png');
    expect((await s.open('projects/p/a/original.png')).size).toBe(5);
    await expect(s.writeTemp(Readable.from([Buffer.alloc(11)]), 10)).rejects.toThrow();
  });
});

describe('names and types', () => {
  it('cleans display names', () => {
    expect(cleanName('a/b\\c\u202egnp.png')).toBe('cgnp.png');
    expect(cleanName('')).toBe('Untitled');
    expect(() => encodeURIComponent(cleanName('x'.repeat(199) + '\u{1F600}\u{1F600}'))).not.toThrow();
  });
  it('recognises DXF with a comment header and a byte-order mark', () => {
    expect(detectType(Buffer.from('\ufeff999\nmade by x\n  0\nSECTION\n  2\nHEADER\n'))).toEqual({ mime: 'image/vnd.dxf' });
  });
});

describe('contracts', () => {
  it('only moves jobs forward', () => {
    expect(canTransition('QUEUED', 'ANALYZING')).toBe(true);
    expect(canTransition('ANALYZING', 'COMPLETED')).toBe(true);
    expect(canTransition('OPTIMIZING', 'ANALYZING')).toBe(false);
    expect(canTransition('FAILED', 'ANALYZING')).toBe(false);
  });
  it('refuses weak configuration without echoing secrets', () => {
    expect(() => loadEnv({ ...process.env, INTERNAL_API_TOKEN: 'hunter2' })).toThrow(/INTERNAL_API_TOKEN/);
    expect(() => loadEnv({ ...process.env, INTERNAL_API_TOKEN: 'hunter2' })).not.toThrow(/hunter2/);
  });
});
