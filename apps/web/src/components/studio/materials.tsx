'use client';
import type { SceneMaterial } from '@planform/scene-schema';
import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { DoubleSide, MeshStandardMaterial, Plane, Vector3 } from 'three';
import { patternTexture } from '@/lib/pattern-texture';
import { useScene } from '@/lib/scene-store';

/** Cuts walls down so the rooms behind them can be seen. */
export const LOW_WALL = 1.05;
const LOW_PLANE = new Plane(new Vector3(0, -1, 0), LOW_WALL);

type Look = Pick<SceneMaterial, 'baseColor' | 'roughness' | 'metalness' | 'opacity'> & { emissive?: string | null | undefined; pattern?: SceneMaterial['pattern'] | undefined };
const make = (m: Look) => new MeshStandardMaterial({
  ...(m.pattern ? { map: patternTexture(m.pattern, m.baseColor), color: '#ffffff' } : { color: m.baseColor }), roughness: m.roughness, metalness: m.metalness, opacity: m.opacity, transparent: m.opacity < 1, depthWrite: m.opacity >= 1,
  emissive: m.emissive ?? '#000000',
});

export const BUILTIN = {
  wall: { baseColor: '#e8e4da', roughness: 0.85, metalness: 0, opacity: 1 }, floor: { baseColor: '#b79f82', roughness: 0.75, metalness: 0, opacity: 1 },
  ceiling: { baseColor: '#f4f2ee', roughness: 0.9, metalness: 0, opacity: 1 }, door: { baseColor: '#8a6a4a', roughness: 0.7, metalness: 0, opacity: 1 },
  frame: { baseColor: '#f2f0ec', roughness: 0.6, metalness: 0, opacity: 1 }, glass: { baseColor: '#bcd6e0', roughness: 0.05, metalness: 0, opacity: 0.28 },
} satisfies Record<string, Look>;

type Get = (id: string | null | undefined, fallback: Look, clipped?: boolean, plain?: boolean) => MeshStandardMaterial;
const Ctx = createContext<Get>(() => { throw new Error('no materials'); });
export const useMaterials = () => useContext(Ctx);

/** One GPU material per finish, shared by everything that uses it. */
export function Materials({ children }: { children: React.ReactNode }) {
  const list = useScene((s) => s.scene!.materials), low = useScene((s) => s.walls === 'low' && s.view === 'orbit');
  const cache = useRef(new Map<string, MeshStandardMaterial>());
  const get = useMemo<Get>(() => {
    const by = new Map(list.map((m) => [m.id, m]));
    return (id, fallback, clipped = false, plain = false) => {
      const found: Look = (id ? by.get(id) : undefined) ?? fallback;
      // Furniture has no texture coordinates in metres, so patterns there would be stretched.
      const look = plain && found.pattern ? { ...found, pattern: undefined } : found;
      const key = `${look.baseColor}|${look.roughness}|${look.metalness}|${look.opacity}|${look.emissive ?? ''}|${clipped && low}|${look.pattern ? JSON.stringify(look.pattern) : ''}`;
      let m = cache.current.get(key);
      if (!m) {
        m = make(look);
        if (clipped && low) {
          m.clippingPlanes = [LOW_PLANE];
          // A cut wall is open at the top. Its inside faces close the view.
          m.side = DoubleSide;
        }
        cache.current.set(key, m);
      }
      return m;
    };
  }, [list, low]);
  useEffect(() => {
    const c = cache.current;
    return () => { c.forEach((m) => m.dispose()); c.clear(); };
  }, []);
  return <Ctx.Provider value={get}>{children}</Ctx.Provider>;
}
