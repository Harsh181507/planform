import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { changePasswordSchema, deleteAccountSchema, type ChangePasswordInput, type DeleteAccountInput } from '@planform/contracts';
import type { Request, Response } from 'express';
import { AuthService } from '../auth/auth.service';
import { SessionService } from '../auth/session.service';
import { UserId } from '../common/decorators';
import { ZodPipe } from '../common/pipes';
import { RateLimit } from '../common/rate-limit';
import { AccountService } from './account.service';

@Controller('api/v1/account')
export class AccountController {
  constructor(private readonly account: AccountService, private readonly auth: AuthService, private readonly sessions: SessionService) {}

  private token(req: Request): string {
    return String(req.cookies?.[this.sessions.cookieName] ?? '');
  }

  @Get('sessions')
  list(@UserId() userId: string, @Req() req: Request) {
    return this.sessions.list(userId, this.token(req));
  }

  @Delete('sessions/:id') @HttpCode(204)
  end(@UserId() userId: string, @Param('id') id: string) {
    return this.sessions.end(userId, id);
  }

  @Post('sessions/end-others') @HttpCode(204)
  endOthers(@UserId() userId: string, @Req() req: Request) {
    return this.sessions.endAll(userId, this.token(req));
  }

  /** Every session ends, and this browser gets a new one. */
  @Post('password') @HttpCode(204) @RateLimit({ name: 'password', limit: 20, windowSec: 900 })
  async password(@UserId() userId: string, @Body(new ZodPipe(changePasswordSchema)) body: ChangePasswordInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.changePassword(userId, body);
    await this.sessions.endAll(userId);
    res.cookie(this.sessions.cookieName, await this.sessions.create(userId, req.headers['user-agent']), this.sessions.cookieOptions());
  }

  @Post('delete') @HttpCode(204) @RateLimit({ name: 'delete-account', limit: 10, windowSec: 900 })
  async remove(@UserId() userId: string, @Body(new ZodPipe(deleteAccountSchema)) body: DeleteAccountInput, @Res({ passthrough: true }) res: Response) {
    await this.account.remove(userId, body.password);
    const { maxAge: _, ...options } = this.sessions.cookieOptions();
    res.clearCookie(this.sessions.cookieName, options);
  }
}
