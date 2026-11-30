import type { SupportedMime } from '@planform/contracts';

export type Detection = { mime: SupportedMime } | { mime: null; reason: string };

const starts = (b: Buffer, bytes: readonly number[], at = 0) => bytes.every((v, i) => b[at + i] === v);
const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');

/** Decides the type from content alone. Full decoding happens later, in the isolated worker. */
export function detectType(head: Buffer): Detection {
  if (starts(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png' };
  if (starts(head, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg' };
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return { mime: 'image/webp' };
  if (ascii(head, 0, 5) === '%PDF-') return { mime: 'application/pdf' };
  if (/^AC1\d{3}/.test(ascii(head, 0, 6))) {
    return { mime: null, reason: 'DWG is a closed format. In your CAD program, save the drawing as DXF and upload that.' };
  }
  if (ascii(head, 0, 18) === 'AutoCAD Binary DXF') {
    return { mime: null, reason: 'This is a binary DXF. Save it again as ASCII DXF.' };
  }
  if (ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (/^(hei|hev|mif1|msf1)/.test(brand)) return { mime: null, reason: 'HEIC photos are not supported yet. Export the photo as JPEG.' };
    if (brand === 'avif') return { mime: null, reason: 'AVIF is not supported. Export the image as PNG or JPEG.' };
    return { mime: null, reason: 'Video is not supported yet. Upload still images.' };
  }
  // ASCII DXF: group code 0 then SECTION, optionally after 999 comment pairs and a byte-order mark.
  const text = head.toString('utf8').replace(/^﻿/, '');
  if (!head.includes(0) && /^(\s*999\r?\n[^\r\n]*\r?\n)*\s*0\r?\n\s*SECTION\s/.test(text)) return { mime: 'image/vnd.dxf' };
  return { mime: null, reason: 'The file content is not PNG, JPEG, WebP, PDF or DXF.' };
}

/** Display name only. It is never used to build a path. */
export function cleanName(raw: string | undefined): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const safe = base.toWellFormed().normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  // By code point, so an emoji at the limit is not cut in half.
  return [...safe].slice(0, 200).join('') || 'Untitled';
}
