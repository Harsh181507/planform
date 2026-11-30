import { feetToMeters, formatFeetInches, METERS_PER_FOOT } from '@planform/scene-schema';
import type { Units } from './plan-store';

export const showLength = (m: number, u: Units) => (u === 'm' ? `${m.toFixed(2)} m` : formatFeetInches(m));
export const showArea = (m2: number, u: Units) => (u === 'm' ? `${m2.toFixed(1)} m²` : `${(m2 / METERS_PER_FOOT ** 2).toFixed(0)} sq ft`);

/** Reads 3.42, 3,42 m, 12'6", 12' 6 1/2" or 6". A bare number is in the chosen unit. Null when it is not a length. */
export function parseLength(raw: string, u: Units): number | null {
  const s = raw.trim().toLowerCase().replace(/[′’]/g, "'").replace(/[″”]/g, '"').replace(/(\d),(\d)/g, '$1.$2');
  const num = (v: string | undefined): number => {
    const m = /^(?:(\d+(?:\.\d+)?)(?:\s+|$))?(?:(\d+)\/(\d+))?$/.exec((v ?? '').trim());
    if (!m || (!m[1] && !m[2]) || m[3] === '0') return NaN;
    return Number(m[1] ?? 0) + (m[2] ? Number(m[2]) / Number(m[3]) : 0);
  };
  let value = NaN, m: RegExpExecArray | null;
  if ((m = /^(\d+(?:\.\d+)?)\s*(m|cm|mm)?$/.exec(s))) {
    const unit = m[2] ?? (u === 'm' ? 'm' : 'ft');
    value = Number(m[1]) * { m: 1, cm: 0.01, mm: 0.001, ft: METERS_PER_FOOT }[unit]!;
  } else if ((m = /^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:([\d. /]+?)\s*(?:"|in)?)?$/.exec(s))) {
    value = feetToMeters(Number(m[1]), m[2] ? num(m[2]) : 0);
  } else if ((m = /^([\d. /]+?)\s*(?:"|in)$/.exec(s))) value = feetToMeters(0, num(m[1]));
  return Number.isFinite(value) && value > 0 ? value : null;
}
