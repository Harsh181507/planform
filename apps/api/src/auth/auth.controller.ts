import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from '@planform/contracts';
import type { Request, Response } from 'express';
import { Public, UserId } from '../common/decorators';
import { ZodPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService) {}

  @Public() @Post('register') @RateLimit({ name: 'register', limit: 30, windowSec: 3600 })
  async register(@Body(new ZodPipe(registerSchema)) body: RegisterInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.register(body);
    await this.startSession(user.id, req, res);
    return user;
  }

  @Public() @Post('login') @HttpCode(200) @RateLimit({ name: 'login', limit: 30, windowSec: 900 })
  async login(@Body(new ZodPipe(loginSchema)) body: LoginInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.auth.login(body);
    await this.startSession(user.id, req, res);
    return user;
  }

  @Public() @Post('logout') @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token: unknown = req.cookies?.[this.sessions.cookieName];
    if (typeof token === 'string') await this.sessions.destroy(token);
    const { maxAge: _, ...options } = this.sessions.cookieOptions();
    res.clearCookie(this.sessions.cookieName, options);
  }

  @Get('me')
  me(@UserId() userId: string) {
    return this.auth.me(userId);
  }

  /** Any earlier session on this browser ends, so a planted cookie cannot survive sign-in. */
  private async startSession(userId: string, req: Request, res: Response) {
    const old: unknown = req.cookies?.[this.sessions.cookieName];
    if (typeof old === 'string') await this.sessions.destroy(old);
    res.cookie(this.sessions.cookieName, await this.sessions.create(userId, req.headers['user-agent']), this.sessions.cookieOptions());
  }
}
