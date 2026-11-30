import { FILE_KINDS, type AssetDto, type ProjectStatus, type ProjectType, type SourceType, type SupportedMime } from '@planform/contracts';

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export const day = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso));
export const fileKind = (mime: string) => FILE_KINDS[mime as SupportedMime]?.label ?? 'File';

export const PROJECT_TYPE: Record<ProjectType, string> = { HOUSE: 'House', APARTMENT: 'Apartment', ROOM: 'Room', OFFICE: 'Office', OTHER: 'Other' };
export const SOURCE: Record<SourceType, string> = { FLOOR_PLAN: 'Floor plan', ROOM_PHOTOS: 'Room photos' };
export const STATUS: Record<ProjectStatus, { label: string; tone: 'muted' | 'pencil' | 'good' | 'bad' }> = {
  DRAFT: { label: 'No files yet', tone: 'muted' },
  PROCESSING: { label: 'Working', tone: 'pencil' },
  FILES_READY: { label: 'Files ready', tone: 'good' },
  PLAN_DRAFT: { label: 'To check', tone: 'pencil' },
  MODEL_READY: { label: 'Model ready', tone: 'good' },
  NEEDS_ATTENTION: { label: 'Needs attention', tone: 'bad' },
};

/** Facts the worker measured, in the order people ask for them. */
export function inspectionFacts(a: AssetDto): string[] {
  const i = a.inspection;
  if (!i) return [];
  const out: string[] = [];
  if (i.dxf) {
    if (i.dxf.extents) {
      const n = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
      out.push(`${n.format(i.dxf.extents.width)} × ${n.format(i.dxf.extents.height)} ${i.dxf.units ?? 'units'}`);
    }
    out.push(`${i.dxf.layerCount} layers`);
    out.push(`${Object.values(i.dxf.entityCounts).reduce((a2, b) => a2 + b, 0)} entities`);
  } else if (i.kind === 'pdf') out.push(i.pageCount === 1 ? '1 page' : `${i.pageCount} pages`);
  else out.push(`${i.widthPx} × ${i.heightPx} px`);
  if (i.skewDegrees !== null) out.push(`Skew ${i.skewDegrees.toFixed(1)}°`);
  return out;
}
