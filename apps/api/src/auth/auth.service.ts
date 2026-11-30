import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { hash, verify } from '@node-rs/argon2';
import type { ChangePasswordInput, LoginInput, RegisterInput, UserDto } from '@planform/contracts';
import type { Redis } from 'ioredis';
import type { Model } from 'mongoose';
import { AppError, unauthorized } from '../common/errors';
import { hit, tooMany } from '../common/rate-limit';
import { REDIS } from '../common/redis.module';
import { MetricsService } from '../metrics/metrics.service';
import { toUserDto, User, type UserDoc } from './user.schema';

// OWASP argon2id baseline. Algorithm 2 is argon2id, the library default.
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
const FAIL_LIMIT = 10;
const FAIL_WINDOW = 15 * 60;

@Injectable()
export class AuthService {
  private dummy?: Promise<string>;

  constructor(@InjectModel(User.name) private readonly users: Model<User>, @Inject(REDIS) private readonly redis: Redis, private readonly metrics: MetricsService) {}

  async register(input: RegisterInput): Promise<UserDto> {
    const passwordHash = await hash(input.password, ARGON);
    try {
      const u = await this.users.create({ name: input.name, email: input.email, passwordHash, role: 'USER' });
      return toUserDto(u as UserDoc);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) {
        throw new AppError(HttpStatus.CONFLICT, 'EMAIL_TAKEN', 'An account with this email already exists', {
          email: 'An account with this email already exists',
        });
      }
      throw e;
    }
  }

  async login(input: LoginInput): Promise<UserDto> {
    const failKey = `login-fail:${input.email}`;
    if (Number(await this.redis.get(failKey)) >= FAIL_LIMIT) {
      this.metrics.login('locked');
      throw tooMany(FAIL_WINDOW);
    }
    const user = await this.users.findOne({ email: input.email }).select('+passwordHash');
    // Same work for an unknown email, so timing does not reveal which accounts exist.
    const stored = user?.passwordHash ?? (await (this.dummy ??= hash('not-a-real-password', ARGON)));
    const ok = await verify(stored, input.password);
    if (!user || !ok) {
      await hit(this.redis, failKey, FAIL_WINDOW);
      this.metrics.login('refused');
      throw unauthorized('BAD_CREDENTIALS', 'Email or password is incorrect');
    }
    await this.redis.del(failKey);
    this.metrics.login('ok');
    return toUserDto(user as UserDoc);
  }

  /** Asked again before anything that cannot be taken back. A stolen session must not be able to guess it. */
  async checkPassword(userId: string, password: string): Promise<void> {
    const key = `password-fail:${userId}`;
    if (Number(await this.redis.get(key)) >= FAIL_LIMIT) throw tooMany(FAIL_WINDOW);
    const user = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw unauthorized();
    if (!(await verify(user.passwordHash, password))) {
      await hit(this.redis, key, FAIL_WINDOW);
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'WRONG_PASSWORD', 'That is not your password', { password: 'That is not your password' });
    }
    await this.redis.del(key);
  }

  async changePassword(userId: string, input: ChangePasswordInput): Promise<void> {
    await this.checkPassword(userId, input.currentPassword);
    await this.setPassword(userId, input.newPassword);
  }

  async setPassword(userId: string, password: string): Promise<void> {
    await this.users.updateOne({ _id: userId }, { $set: { passwordHash: await hash(password, ARGON) } });
  }

  async findByEmail(email: string): Promise<UserDoc | null> {
    return (await this.users.findOne({ email: email.trim().toLowerCase() })) as UserDoc | null;
  }

  async removeUser(userId: string): Promise<void> {
    await this.users.deleteOne({ _id: userId });
  }

  async me(userId: string): Promise<UserDto> {
    const u = await this.users.findById(userId);
    if (!u) throw unauthorized();
    return toUserDto(u as UserDoc);
  }
}
