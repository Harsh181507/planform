import { HttpException, HttpStatus } from '@nestjs/common';

export class AppError extends HttpException {
  constructor(status: HttpStatus, readonly code: string, message: string, readonly fields?: Record<string, string>) {
    super({ code, message, fields }, status);
  }
}
export const notFound = (what: string) => new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${what} not found`);
export const conflict = (code: string, message: string) => new AppError(HttpStatus.CONFLICT, code, message);
export const badRequest = (code: string, message: string) => new AppError(HttpStatus.BAD_REQUEST, code, message);
export const unauthorized = (code = 'UNAUTHENTICATED', message = 'Sign in to continue') =>
  new AppError(HttpStatus.UNAUTHORIZED, code, message);
export const forbidden = (code: string, message: string) => new AppError(HttpStatus.FORBIDDEN, code, message);
