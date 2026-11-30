export const METERS_PER_FOOT = 0.3048;

export const metersToFeet = (m: number) => m / METERS_PER_FOOT;
export const feetToMeters = (ft: number, inches = 0) => (ft + inches / 12) * METERS_PER_FOOT;

/** Rounds to the nearest inch, carrying so that 11.8 in never prints as 12 in. */
export function formatFeetInches(m: number): string {
  const total = Math.round((Math.abs(m) * 12) / METERS_PER_FOOT);
  const sign = m < 0 && total > 0 ? '-' : '';
  return `${sign}${Math.floor(total / 12)}' ${total % 12}"`;
}
export const formatMeters = (m: number, digits = 2) => `${m.toFixed(digits)} m`;
