import type { SourceType } from './enums';

/** Types the server recognises by content. The client-supplied MIME type is never consulted. */
export const FILE_KINDS = {
  'image/png': { ext: 'png', label: 'PNG' },
  'image/jpeg': { ext: 'jpg', label: 'JPEG' },
  'image/webp': { ext: 'webp', label: 'WebP' },
  'application/pdf': { ext: 'pdf', label: 'PDF' },
  'image/vnd.dxf': { ext: 'dxf', label: 'DXF' },
} as const;
export type SupportedMime = keyof typeof FILE_KINDS;

export const ACCEPTED_BY_SOURCE: Record<SourceType, readonly SupportedMime[]> = {
  FLOOR_PLAN: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'image/vnd.dxf'],
  ROOM_PHOTOS: ['image/png', 'image/jpeg', 'image/webp'],
};

export const acceptAttribute = (source: SourceType): string =>
  [...ACCEPTED_BY_SOURCE[source].flatMap((m) => [m, `.${FILE_KINDS[m].ext}`]), '.jpeg'].join(',');
