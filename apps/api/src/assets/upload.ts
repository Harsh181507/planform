import Busboy from 'busboy';
import { HttpStatus } from '@nestjs/common';
import type { Request } from 'express';
import { AppError, badRequest } from '../common/errors';
import { Storage, TooLargeError, type TempFile } from '../storage/storage';
import { cleanName } from './signature';

export interface ReceivedFile { name: string; temp: TempFile }

const tooLarge = (max: number) =>
  new AppError(HttpStatus.PAYLOAD_TOO_LARGE, 'FILE_TOO_LARGE', `Files can be at most ${Math.round(max / 1048576)} MB`);

/** Streams exactly one multipart file to temporary storage. Memory use does not depend on file size. */
export function receiveFile(req: Request, storage: Storage, maxBytes: number): Promise<ReceivedFile> {
  if (Number(req.headers['content-length'] ?? 0) > maxBytes + 64 * 1024) return Promise.reject(tooLarge(maxBytes));
  return new Promise((resolve, reject) => {
    let bb: Busboy.Busboy;
    try {
      bb = Busboy({ headers: req.headers, defParamCharset: 'utf8', limits: { files: 1, fields: 0, parts: 2 } });
    } catch {
      return reject(badRequest('NOT_MULTIPART', 'Send the file as multipart/form-data'));
    }
    let pending: Promise<ReceivedFile> | null = null;
    let settled = false;

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      req.unpipe(bb);
      req.resume();
      void pending?.then((f) => storage.discardTemp(f.temp)).catch(() => undefined);
      reject(err);
    };

    bb.on('file', (field, stream, info) => {
      if (field !== 'file') {
        stream.resume();
        return fail(badRequest('UNEXPECTED_FIELD', 'Send one file in the field named "file"'));
      }
      pending = storage.writeTemp(stream, maxBytes).then((temp) => ({ name: cleanName(info.filename), temp }));
      pending.catch((e) => fail(e instanceof TooLargeError ? tooLarge(maxBytes) : e));
    });
    bb.on('filesLimit', () => fail(badRequest('TOO_MANY_FILES', 'Send one file per request')));
    bb.on('error', () => fail(badRequest('BAD_MULTIPART', 'The upload was malformed')));
    req.on('aborted', () => fail(badRequest('UPLOAD_ABORTED', 'The upload was interrupted')));
    bb.on('close', () => {
      if (settled) return;
      if (!pending) return fail(badRequest('NO_FILE', 'No file was sent'));
      pending.then((f) => {
        if (settled) return;
        settled = true;
        resolve(f);
      }, fail);
    });
    req.pipe(bb);
  });
}
