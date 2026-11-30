import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { SessionDto } from '@planform/contracts';
import type { CookieOptions } from 'express';
import type { Redis } from 'ioredis';
import { REDIS } from '../common/redis.module';
import { ENV, type Env } from '../config/env';

const IDLE_SEC = 14 * 24 * 3600;
const ABSOLUTE_MS = 60 * 24 * 3600 * 1000;

const TOUCH_MS = 60_000;

interface StoredSession { userId: string; createdAt: number; lastSeenAt?: number; device?: string }

/** Enough for people to recognise their own. The full header is not kept. */
export function deviceName(agent: string | undefined): string {
  const a = agent ?? '';
  const os = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) ? 'iPad' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac OS X/.test(a) ? 'Mac' : /Linux/.test(a) ? 'Linux' : null;
  const browser = /Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : null;
  return browser && os ? `${browser} on ${os}` : (browser ?? os ?? 'Unknown device');
}

@Injectable()
export class SessionService {
  readonly cookieName: string;
  constructor(@Inject(REDIS) private readonly redis: Redis, @Inject(ENV) private readonly env: Env) {
    // The __Host- prefix makes browsers refuse the cookie unless Secure, path=/ and without Domain.
    this.cookieName = env.COOKIE_SECURE ? '__Host-planform' : 'planform';
  }

  cookieOptions(): CookieOptions {
    return { httpOnly: true, secure: this.env.COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge: IDLE_SEC * 1000 };
  }

  async create(userId: string, agent?: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now(), value: StoredSession = { userId, createdAt: now, lastSeenAt: now, device: deviceName(agent) };
    await this.redis.multi().set(this.key(token), JSON.stringify(value), 'EX', IDLE_SEC)
      .sadd(this.index(userId), this.hash(token)).expire(this.index(userId), ABSOLUTE_MS / 1000).exec();
    return token;
  }

  async resolve(token: string): Promise<string | null> {
    const raw = await this.redis.get(this.key(token));
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredSession;
    if (Date.now() - s.createdAt > ABSOLUTE_MS) {
      await this.destroy(token);
      return null;
    }
    if (Date.now() - (s.lastSeenAt ?? 0) > TOUCH_MS) {
      // XX: a session that was ended in the meantime stays ended.
      const kept = await this.redis.set(this.key(token), JSON.stringify({ ...s, lastSeenAt: Date.now() }), 'EX', IDLE_SEC, 'XX');
      if (!kept) return null;
      // Sessions from before there was a list join it here.
      await this.redis.multi().sadd(this.index(s.userId), this.hash(token)).expire(this.index(s.userId), ABSOLUTE_MS / 1000).exec();
    }
    return s.userId;
  }

  async destroy(token: string) {
    await this.redis.del(this.key(token));
  }

  async list(userId: string, currentToken: string): Promise<SessionDto[]> {
    const hashes = await this.redis.smembers(this.index(userId));
    if (!hashes.length) return [];
    const raw = await this.redis.mget(hashes.map((h) => `sess:${h}`));
    const gone = hashes.filter((_, i) => !raw[i]);
    if (gone.length) await this.redis.srem(this.index(userId), ...gone);
    const current = this.hash(currentToken);
    return hashes.flatMap((h, i) => {
      if (!raw[i]) return [];
      const s = JSON.parse(raw[i]) as StoredSession;
      return [{ id: h.slice(0, 32), device: s.device ?? 'Unknown device', createdAt: new Date(s.createdAt).toISOString(), lastSeenAt: new Date(s.lastSeenAt ?? s.createdAt).toISOString(), current: h === current }];
    }).sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  /** Looked up among the person's own sessions only. */
  async end(userId: string, id: string): Promise<void> {
    const h = /^[0-9a-f]{32}$/.test(id) ? (await this.redis.smembers(this.index(userId))).find((x) => x.startsWith(id)) : undefined;
    if (h) await this.redis.multi().del(`sess:${h}`).srem(this.index(userId), h).exec();
  }

  async endAll(userId: string, exceptToken?: string): Promise<void> {
    const keep = exceptToken ? this.hash(exceptToken) : null;
    const hashes = (await this.redis.smembers(this.index(userId))).filter((h) => h !== keep);
    if (hashes.length) await this.redis.multi().del(hashes.map((h) => `sess:${h}`)).srem(this.index(userId), ...hashes).exec();
  }

  private index(userId: string) {
    return `user-sess:${userId}`;
  }

  /** Only the hash is stored, so a Redis dump cannot be replayed as cookies. */
  private key(token: string) {
    return `sess:${this.hash(token)}`;
  }
  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
