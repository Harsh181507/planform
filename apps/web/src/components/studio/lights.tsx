'use client';
import type { SceneDocument, SceneLight } from '@planform/scene-schema';
import { useMemo } from 'react';
import { useScene } from '@/lib/scene-store';
import { Surroundings } from './surroundings';

/** Used until the scene has lights of its own. Nothing is stored until someone changes one. */
export const DEFAULT_SUN: SceneLight = {
  id: 'light_000000000000sun0', layer: 'decorative', name: 'Sun', kind: 'sun', color: '#fff3e0', intensity: 2.2, position: [-0.45, 1, 0.55], target: null, castShadow: true,
};
export const DEFAULT_AMBIENT: SceneLight = {
  id: 'light_00000000ambient0', layer: 'decorative', name: 'Daylight', kind: 'ambient', color: '#ffffff', intensity: 1.1, position: null, target: null, castShadow: false,
};
export const lightOf = (scene: SceneDocument, d: SceneLight) => scene.lights.find((l) => l.id === d.id) ?? d;

export function bounds(scene: SceneDocument) {
  const xs = scene.walls.flatMap((w) => [w.start[0], w.end[0]]), zs = scene.walls.flatMap((w) => [w.start[1], w.end[1]]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, width: x1 - x0, depth: z1 - z0, height: Math.max(...scene.walls.map((w) => w.height.value)) };
}

export function Lights() {
  const scene = useScene((s) => s.scene!);
  const b = useMemo(() => bounds(scene), [scene]);
  const sun = lightOf(scene, DEFAULT_SUN), ambient = lightOf(scene, DEFAULT_AMBIENT);
  const r = Math.max(b.width, b.depth) * 0.75 + 1, [dx, dy, dz] = sun.position ?? [0, 1, 0], l = Math.hypot(dx, dy, dz) || 1;
  const target = useMemo(() => [b.cx, 0, b.cz] as [number, number, number], [b.cx, b.cz]);
  return (
    <>
      <hemisphereLight color={ambient.color} groundColor="#a39d92" intensity={ambient.intensity * 0.75} />
      <Surroundings intensity={ambient.intensity * 0.4} />
      <directionalLight color={sun.color} intensity={sun.intensity} position={[target[0] + (dx / l) * r * 3, (dy / l) * r * 3, target[2] + (dz / l) * r * 3]} castShadow={sun.castShadow}
        shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.025}
        shadow-camera-left={-r} shadow-camera-right={r} shadow-camera-top={r} shadow-camera-bottom={-r} shadow-camera-near={0.1} shadow-camera-far={r * 6}
        ref={(d) => { if (d) { d.target.position.set(...target); d.target.updateMatrixWorld(); } }} />
      {scene.lights.filter((x) => x.kind === 'point' && x.position).map((x) => (
        <group key={x.id} position={x.position!}>
          <pointLight color={x.color} intensity={x.intensity} distance={9} decay={2} castShadow={x.castShadow} />
          <mesh onClick={(e) => { e.stopPropagation(); useScene.getState().select({ kind: 'light', id: x.id }); }}>
            <sphereGeometry args={[0.06, 16, 12]} /><meshBasicMaterial color={x.color} />
          </mesh>
        </group>
      ))}
    </>
  );
}
