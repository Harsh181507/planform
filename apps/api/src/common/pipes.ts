import { HttpStatus, Injectable, PipeTransform } from '@nestjs/common';
import { isObjectIdOrHexString } from 'mongoose';
import type { ZodType } from 'zod';
import { AppError, notFound } from './errors';

@Injectable()
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    const r = this.schema.safeParse(value ?? {});
    if (r.success) return r.data;
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join('.') || '_'] ??= i.message;
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_FAILED', 'Check the highlighted fields', fields);
  }
}

/** A malformed id cannot exist, so it is reported like a missing one. */
@Injectable()
export class IdPipe implements PipeTransform<string, string> {
  transform(value: string) {
    if (!isObjectIdOrHexString(value)) throw notFound('Resource');
    return value;
  }
}
