'use client';
import { OrbitControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import type { ModelResult } from '@planform/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Box3, Group, Mesh, MOUSE, Vector3, type Material, type PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { OrbitControls as Controls } from 'three-stdlib';
import { Surroundings } from '../studio/surroundings';
import { Button } from '../ui/button';

export type ViewName = 'outside' | 'top';

export default function ModelViewer({ url, bounds }: { url: string; bounds: ModelResult['bounds'] }) {
  const [model, setModel] = useState<Group | null>(null), [error, setError] = useState(false);
  const [ceilings, setCeilings] = useState(false), [view, setView] = useState<{ name: ViewName; n: number }>({ name: 'outside', n: 0 });
  useEffect(() => {
    let live = true, loaded: Group | null = null;
    setModel(null);
    setError(false);
    new GLTFLoader().loadAsync(url).then((g) => {
      loaded = g.scene;
      if (!live) return dispose(loaded);
      g.scene.traverse((o) => {
        if (o instanceof Mesh) {
          const see = (o.material as Material).transparent;
          o.castShadow = !see;
          o.receiveShadow = true;
        }
      });
      setModel(g.scene);
    }).catch(() => live && setError(true));
    return () => {
      live = false;
      if (loaded) dispose(loaded);
    };
  }, [url]);
  useEffect(() => {
    model?.traverse((o) => { if (o.userData.group === 'ceilings') o.visible = ceilings; });
  }, [model, ceilings]);

  if (error) return <p role="alert" className="p-6 text-bad">The 3D file could not be loaded. Reload the page to try again.</p>;
  return (
    <div className="relative size-full" data-testid="viewer" data-loaded={!!model}>
      <Canvas shadows="soft" dpr={[1, 2]} camera={{ fov: 45, near: 0.05, far: 1000 }} gl={{ preserveDrawingBuffer: true }}>
        <color attach="background" args={['#1a2123']} />
        <hemisphereLight args={['#ffffff', '#a39d92', 0.8]} />
        <Surroundings />
        <Sun bounds={bounds} />
        {model && <Centered model={model} bounds={bounds} view={view} />}
      </Canvas>
      {!model && <p className="absolute inset-0 grid place-items-center text-muted">Loading the model</p>}
      <div className="absolute bottom-3 left-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="bg-panel" onClick={() => setView((v) => ({ name: 'outside', n: v.n + 1 }))}>Outside view</Button>
        <Button size="sm" variant="outline" className="bg-panel" onClick={() => setView((v) => ({ name: 'top', n: v.n + 1 }))}>Top view</Button>
        <Button size="sm" variant="outline" className="bg-panel" aria-pressed={ceilings} onClick={() => setCeilings(!ceilings)}>{ceilings ? 'Hide ceilings' : 'Show ceilings'}</Button>
      </div>
    </div>
  );
}

function dispose(root: Group) {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose();
    for (const m of [o.material].flat()) (m as Material).dispose();
  });
}

function Sun({ bounds }: { bounds: ModelResult['bounds'] }) {
  const r = Math.max(bounds.width, bounds.depth) * 0.8;
  return (
    <directionalLight position={[-r * 0.7, r * 1.6, r * 0.9]} intensity={2.2} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.02}
      shadow-camera-left={-r} shadow-camera-right={r} shadow-camera-top={r} shadow-camera-bottom={-r} shadow-camera-far={r * 5} />
  );
}

function Centered({ model, bounds, view }: { model: Group; bounds: ModelResult['bounds']; view: { name: ViewName; n: number } }) {
  const controls = useRef<Controls>(null);
  const camera = useThree((s) => s.camera) as PerspectiveCamera, size = useThree((s) => s.size);
  const offset = useMemo(() => {
    const c = new Box3().setFromObject(model).getCenter(new Vector3());
    return new Vector3(-c.x, 0, -c.z);
  }, [model]);
  useEffect(() => {
    const aspect = size.width / size.height;
    const t = Math.tan((camera.fov * Math.PI) / 360);
    if (view.name === 'top') {
      // A hair off vertical, or the orbit controls lose which way is up.
      camera.position.set(0, bounds.height + Math.max(bounds.depth / 2 / t, bounds.width / 2 / t / aspect) * 1.12, 0.001);
    } else {
      const r = Math.hypot(bounds.width, bounds.depth, bounds.height) / 2;
      const d = (r / t / Math.min(1, aspect)) * 1.12;
      camera.position.set(-0.42 * d, 0.62 * d, 0.66 * d);
    }
    controls.current?.target.set(0, view.name === 'top' ? 0 : bounds.height * 0.1, 0);
    controls.current?.update();
  }, [camera, size, bounds, view]);
  return (
    <>
      <primitive object={model} position={offset} />
      <OrbitControls ref={controls} makeDefault enableDamping={false} maxPolarAngle={Math.PI * 0.495} minDistance={0.5} maxDistance={Math.max(bounds.width, bounds.depth) * 5}
        mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }} />
    </>
  );
}
