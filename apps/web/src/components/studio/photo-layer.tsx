'use client';
import { useQuery } from '@tanstack/react-query';
import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { Mesh, Points, PointsMaterial, type Group, type Material } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { api, photoUrl } from '@/lib/api';
import { qk } from '@/lib/hooks';
import { useScene } from '@/lib/scene-store';

/** The photographed surfaces, laid over the room to compare with. Never part of the scene. */
export function PhotoLayer({ projectId }: { projectId: string }) {
  const on = useScene((s) => s.photo), meta = useScene((s) => s.scene!.metadata);
  const invalidate = useThree((s) => s.invalidate);
  const plan = useQuery({ queryKey: [...qk.plan(projectId), 'photo'], queryFn: () => api.plan(projectId), enabled: on, staleTime: 60_000 });
  const [model, setModel] = useState<Group | null>(null);
  const ready = on && !!plan.data?.photo;
  useEffect(() => {
    if (!ready) return;
    let live = true, loaded: Group | null = null;
    const dispose = (g: Group) => g.traverse((o) => {
      if (!(o instanceof Mesh) && !(o instanceof Points)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat()) (m as Material).dispose();
    });
    new GLTFLoader().loadAsync(photoUrl(projectId)).then((g) => {
      loaded = g.scene;
      if (!live) return dispose(loaded);
      loaded.traverse((o) => {
        o.raycast = () => undefined;
        if (o instanceof Points && o.material instanceof PointsMaterial) o.material.size = 0.02;
      });
      setModel(loaded);
      invalidate();
    }).catch(() => undefined);
    return () => {
      live = false;
      if (loaded) dispose(loaded);
      setModel(null);
    };
  }, [ready, projectId, invalidate]);
  const ppm = plan.data?.photo?.pixelsPerMeter, k = meta.planScale, o = meta.planOrigin;
  if (!on || !model || !ppm || !k || !o) return null;
  return <group position={[-o[0] * k, 0, -o[1] * k]} scale={k * ppm}><primitive object={model} /></group>;
}
