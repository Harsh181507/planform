import type { MaterialPattern } from '@planform/scene-schema';

/** Textures are drawn by rule, so they need no files, no licences and no downloads. The GLB generator has the same rules. */
export const PATTERN_PX = 512;

function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Value noise that repeats after `cells` cells, so textures tile without seams. */
function noise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells, y = v * cells, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const s = fx * fx * (3 - 2 * fx), t = fy * fy * (3 - 2 * fy), w = (n: number) => ((n % cells) + cells) % cells;
  const a = hash(w(x0), w(y0), seed), b = hash(w(x0 + 1), w(y0), seed), c = hash(w(x0), w(y0 + 1), seed), d = hash(w(x0 + 1), w(y0 + 1), seed);
  return (a + (b - a) * s) * (1 - t) + (c + (d - c) * s) * t;
}
const fbm = (u: number, v: number, cells: number, seed: number) =>
  (noise(u, v, cells, seed) * 4 + noise(u, v, cells * 2, seed + 1) * 2 + noise(u, v, cells * 4, seed + 2)) / 7;

/** How much of the accent colour shows at a point, from 0 to 1. u and v run from 0 to 1 over one repeat. */
export function patternValue(kind: MaterialPattern['kind'], u: number, v: number): number {
  const frac = (x: number) => x - Math.floor(x);
  switch (kind) {
    case 'planks': {
      const row = Math.floor(v * 8), along = frac(u + hash(row, 7, 3)), board = Math.floor(along * 2);
      const gap = frac(v * 8) < 0.03 || frac(along * 2) < 0.006 ? 1 : 0;
      const grain = noise(frac(u + row * 0.37) * 1, v * 1, 64, 11) * 0.25 + fbm(u, frac(v * 8) / 8 + row / 8, 16, 5) * 0.35;
      return Math.min(1, Math.max(gap, grain + hash(row, board, 9) * 0.35));
    }
    case 'marble': {
      const warp = fbm(u, v, 4, 21) * 1.6;
      const vein = Math.abs(Math.sin((u * 2 + v * 4 + warp * 2) * Math.PI));
      const thin = Math.max(0, 1 - vein * 7) * (0.35 + 0.65 * fbm(u, v, 8, 33));
      return Math.min(1, thin + fbm(u, v, 4, 41) * 0.16);
    }
    case 'tile': return frac(u * 2) < 0.012 || frac(v * 2) < 0.012 ? 1 : fbm(u, v, 8, 51) * 0.12;
    case 'brick': {
      const row = Math.floor(v * 12), x = frac(u * 4 + (row % 2) * 0.5);
      return frac(v * 12) < 0.12 || x < 0.04 ? 1 : fbm(u, v, 16, 61) * 0.25;
    }
    case 'concrete': return fbm(u, v, 6, 71) * 0.7;
    case 'terrazzo': {
      let best = 1;
      const n = 24, cx = Math.floor(u * n), cy = Math.floor(v * n);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          const x = (cx + i + n) % n, y = (cy + j + n) % n;
          const px = (cx + i + 0.2 + 0.6 * hash(x, y, 81)) / n, py = (cy + j + 0.2 + 0.6 * hash(x, y, 82)) / n;
          best = Math.min(best, (Math.hypot(u - px, v - py) * n) / (0.1 + 0.32 * hash(x, y, 83)));
        }
      }
      return best < 1 ? 0.35 + 0.65 * hash(Math.floor(u * n), Math.floor(v * n), 84) : 0;
    }
    case 'fabric': return 0.25 + 0.35 * (frac(u * 64) < 0.5 === frac(v * 64) < 0.5 ? 1 : 0) + noise(u, v, 128, 91) * 0.4;
  }
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

export function patternPixels(p: MaterialPattern, baseColor: string, size = PATTERN_PX): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(size * size * 4), a = rgb(baseColor), b = rgb(p.accent);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = patternValue(p.kind, (x + 0.5) / size, (y + 0.5) / size), i = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) out[i + k] = a[k]! + (b[k]! - a[k]!) * t;
      out[i + 3] = 255;
    }
  }
  return out;
}
