'use client';
import { GizmoHelper, GizmoViewport, OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { interiorPoint } from '@planform/plan-geometry';
import { placeItem, walk, walkColliders } from '@planform/scene-geometry';
import type { Vec2 } from '@planform/scene-schema';
import { useEffect, useMemo, useRef } from 'react';
import { MOUSE, Plane, Raycaster, Vector2, Vector3 } from 'three';
import type { OrbitControls as Controls } from 'three-stdlib';
import { useScene } from '@/lib/scene-store';
import { Furniture } from './furniture';
import { bounds, Lights } from './lights';
import { Materials } from './materials';
import { Minimap } from './minimap';
import { PhotoLayer } from './photo-layer';
import { Structure } from './structure';
import { Walk } from './walk';

export const DRAG_TYPE = 'application/x-planform-item';

export function Viewport() {
  const view = useScene((s) => s.view), scene = useScene((s) => s.scene!);
  const b = useMemo(() => bounds(scene), [scene]);
  const start = useMemo<Vec2>(() => {
    const big = [...scene.rooms].sort((p, q) => area(q.boundary) - area(p.boundary))[0];
    return big ? interiorPoint(big.boundary) : [b.cx, b.cz];
  }, [scene.rooms, b]);
  const drop = useRef<((x: number, y: number) => Vec2 | null) | null>(null);

  const onDrop = (e: React.DragEvent) => {
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (!id) return;
    e.preventDefault();
    const at = drop.current?.(e.clientX, e.clientY);
    if (at) addItem(id, at);
  };
  return (
    <div className="relative size-full" data-testid="viewport" data-view={view}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault(); }} onDrop={onDrop}>
      <Canvas shadows="soft" dpr={[1, 2]} gl={{ preserveDrawingBuffer: true }} onCreated={({ gl }) => { gl.localClippingEnabled = true; }}
        frameloop={view === 'walk' ? 'always' : 'demand'} onPointerMissed={(e) => { if (e.type === 'click' && view !== 'walk') useScene.getState().select(null); }}>
        <color attach="background" args={[view === 'walk' ? '#b9cad3' : '#1a2123']} />
        <Materials>
          <Lights />
          <Structure />
          <Furniture />
          <PhotoLayer projectId={scene.metadata.projectId} />
        </Materials>
        {view === 'walk' && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[b.cx, -0.16, b.cz]} receiveShadow><planeGeometry args={[200, 200]} /><meshStandardMaterial color="#8b9484" roughness={1} /></mesh>
        )}
        {view === 'orbit' && <Orbit b={b} />}
        {view === 'top' && <Top b={b} />}
        {view === 'walk' && <><PerspectiveCamera makeDefault fov={68} near={0.04} far={300} /><Walk start={start} /></>}
        <DropPoint onReady={(f) => { drop.current = f; }} />
        <Redraw />
        {view === 'orbit' && <GizmoHelper alignment="bottom-right" margin={[60, 60]}><GizmoViewport axisColors={['#d8735f', '#7fb38a', '#6f9fb8']} labelColor="#14191b" /></GizmoHelper>}
      </Canvas>
      {view === 'walk' && <>
        <Minimap />
        <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-sm bg-panel/90 px-3 py-1.5 text-sm text-muted">
          W A S D to walk, Shift to hurry, mouse to look (click first), Q and E to turn
        </p>
      </>}
    </div>
  );
}

const area = (p: readonly Vec2[]) => Math.abs(p.reduce((s, a, i) => { const n = p[(i + 1) % p.length]!; return s + a[0] * n[1] - n[0] * a[1]; }, 0));

/** Adds an item on the floor, out of the walls where there is room, and selects it. */
export function addItem(id: string, at: Vec2) {
  const s = useScene.getState();
  if (!s.scene) return;
  const o = placeItem(id, s.scene.levels[0]!.id, [0, 0, 0]);
  const r = Math.min(o.dimensions.width.value, o.dimensions.depth.value) / 2;
  const p = o.collision === 'none' ? at : walk(at, [0.001, 0], walkColliders(s.scene), Math.max(0.1, r));
  o.transform.position = [Math.round(p[0] * 100) / 100, 0, Math.round(p[1] * 100) / 100];
  if (s.dispatch([{ op: 'ADD_OBJECT', object: o }])) s.select({ kind: 'object', id: o.id });
}

/** With frames drawn on demand, every change to the scene or the view has to ask for one. */
function Redraw() {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => useScene.subscribe(() => invalidate()), [invalidate]);
  return null;
}

function DropPoint({ onReady }: { onReady: (f: (x: number, y: number) => Vec2 | null) => void }) {
  const get = useThree((s) => s.get);
  useEffect(() => {
    const ray = new Raycaster(), floor = new Plane(new Vector3(0, 1, 0), 0), hit = new Vector3();
    onReady((x, y) => {
      const { camera, gl } = get(), r = gl.domElement.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), camera);
      return ray.ray.intersectPlane(floor, hit) ? [hit.x, hit.z] : null;
    });
  }, [get, onReady]);
  return null;
}

type B = ReturnType<typeof bounds>;
function Orbit({ b }: { b: B }) {
  const controls = useRef<Controls>(null), size = useThree((s) => s.size);
  const first = useRef(b);
  const r = Math.hypot(first.current.width, first.current.depth, first.current.height) / 2, d = (r / Math.tan(Math.PI / 8) / Math.min(1, size.width / size.height)) * 1.05;
  const { cx, cz } = first.current;
  // Placed once. Editing must not move the camera.
  const at = useRef<[number, number, number]>([cx - 0.4 * d, 0.65 * d, cz + 0.65 * d]);
  return (
    <>
      <PerspectiveCamera makeDefault fov={45} near={0.05} far={1000} position={at.current} />
      <OrbitControls ref={controls} makeDefault enableDamping={false} target={[cx, 0.6, cz]} maxPolarAngle={Math.PI * 0.495} minDistance={0.6} maxDistance={d * 4}
        mouseButtons={{ LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }} />
    </>
  );
}

function Top({ b }: { b: B }) {
  const size = useThree((s) => s.size), first = useRef(b);
  const { cx, cz, width, depth } = first.current;
  const zoom = Math.min(size.width / (width + 2), size.height / (depth + 2));
  return (
    <>
      <OrthographicCamera makeDefault zoom={zoom} near={0.1} far={200} position={[cx, 60, cz + 0.0001]} />
      <OrbitControls makeDefault enableRotate={false} enableDamping={false} target={[cx, 0, cz]} mouseButtons={{ LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }} />
    </>
  );
}
