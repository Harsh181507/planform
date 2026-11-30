import type { MaterialPattern } from '@planform/scene-schema';
import { PATTERN_PX, patternPixels } from '@planform/scene-geometry';
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';

const cache = new Map<string, DataTexture>();
const LIMIT = 32;

/** Dragging a colour makes many, so only the latest are kept. Three uploads a disposed one again if it is still used. */
export function patternTexture(p: MaterialPattern, baseColor: string): DataTexture {
  const key = `${p.kind}|${p.accent}|${p.size}|${baseColor}`;
  let t = cache.get(key);
  if (!t) {
    t = new DataTexture(patternPixels(p, baseColor), PATTERN_PX, PATTERN_PX);
    t.colorSpace = SRGBColorSpace;
    t.wrapS = t.wrapT = RepeatWrapping;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    // Texture coordinates on walls and floors are metres.
    t.repeat.set(1 / p.size, 1 / p.size);
    t.needsUpdate = true;
  }
  cache.delete(key);
  cache.set(key, t);
  if (cache.size > LIMIT) {
    const [old, tex] = cache.entries().next().value!;
    tex.dispose();
    cache.delete(old);
  }
  return t;
}
