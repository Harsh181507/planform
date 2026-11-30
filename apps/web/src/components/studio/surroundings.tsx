'use client';
import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { PMREMGenerator } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/** Soft light from all around, so metal has something to reflect and ceilings are lit. Generated here, nothing is fetched. */
export function Surroundings({ intensity = 0.4 }: { intensity?: number }) {
  const gl = useThree((s) => s.gl), scene = useThree((s) => s.scene), invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl), room = new RoomEnvironment();
    const map = pmrem.fromScene(room, 0.04);
    scene.environment = map.texture;
    invalidate();
    return () => {
      scene.environment = null;
      map.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, invalidate]);
  useEffect(() => { scene.environmentIntensity = intensity; invalidate(); }, [scene, intensity, invalidate]);
  return null;
}
