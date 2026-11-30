'use client';
import { TransformControls } from '@react-three/drei';
import type { SceneObject } from '@planform/scene-schema';
import { catalogItem } from '@planform/scene-geometry';
import { memo, useEffect, useRef, useState } from 'react';
import { BoxGeometry, CylinderGeometry, MathUtils, type Group } from 'three';
import { useScene } from '@/lib/scene-store';
import { Outline } from './outline';
import { useMaterials } from './materials';
import { pick } from './structure';

// Every part of every object is one of these two, scaled. Nothing is built per object.
const BOX = new BoxGeometry(1, 1, 1), CYLINDER = new CylinderGeometry(0.5, 0.5, 1, 24);

const ON_WALL = new Set(['wall-panel', 'curtains', 'artwork', 'mirror', 'wall-cabinet']);

export function Furniture() {
  const objects = useScene((s) => s.scene!.objects), selected = useScene((s) => s.selected), view = useScene((s) => s.view);
  const walls = useScene((s) => s.walls), ceilings = useScene((s) => s.ceilings);
  // What hangs on a wall or ceiling goes out of the way with it.
  const hidden = (o: SceneObject) => (o.catalogItemId === 'ceiling-panel' ? view === 'top' || (view === 'orbit' && !ceilings) : ON_WALL.has(o.catalogItemId ?? '') && view === 'orbit' && walls === 'hidden');
  const current = selected?.kind === 'object' && view !== 'walk' ? objects.find((o) => o.id === selected.id) : undefined;
  return (
    <>
      {objects.filter((o) => !hidden(o)).map((o) => <Item key={o.id} o={o} selected={current?.id === o.id} />)}
      {current && <Gizmo key={current.id} o={current} />}
    </>
  );
}

const Item = memo(function Item({ o, selected }: { o: SceneObject; selected: boolean }) {
  const material = useMaterials(), item = catalogItem(o.catalogItemId);
  if (!item) return null;
  const d: [number, number, number] = [o.dimensions.width.value, o.dimensions.height.value, o.dimensions.depth.value];
  return (
    <group name={o.id} position={o.transform.position} rotation={o.transform.rotation} onClick={(e) => pick(e, { kind: 'object', id: o.id })}>
      {item.geometry.parts.map((p, i) => {
        const s = item.slots[p.slot]!;
        return (
          <mesh key={i} geometry={p.shape === 'box' ? BOX : CYLINDER} position={[p.at[0] * d[0], p.at[1] * d[1], p.at[2] * d[2]]} scale={[p.size[0] * d[0], p.size[1] * d[1], p.size[2] * d[2]]}
            material={material(o.materials[p.slot], { baseColor: s.color, roughness: s.roughness, metalness: s.metalness, opacity: 1 }, ON_WALL.has(item.id), true)} castShadow receiveShadow />
        );
      })}
      {selected && <group position={[0, d[1] / 2, 0]} scale={d}><Outline geometry={BOX} /></group>}
    </group>
  );
});

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Drags a stand-in, then writes one operation when it is let go. */
function Gizmo({ o }: { o: SceneObject }) {
  const mode = useScene((s) => s.gizmo);
  const target = useRef<Group>(null!);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [x, y, z] = o.transform.position, turn = o.transform.rotation[1];
  useEffect(() => {
    target.current.position.set(x, y, z);
    target.current.rotation.set(0, turn, 0);
  }, [x, y, z, turn]);
  const live = () => {
    const real = target.current.parent?.getObjectByName(o.id);
    real?.position.copy(target.current.position);
    real?.rotation.copy(target.current.rotation);
  };
  const commit = () => {
    const p = target.current.position, t = round(MathUtils.euclideanModulo(target.current.rotation.y + Math.PI, Math.PI * 2) - Math.PI);
    const pos: [number, number, number] = [round(p.x), Math.max(0, round(p.y)), round(p.z)];
    const done = mode === 'rotate'
      ? useScene.getState().dispatch([{ op: 'ROTATE_OBJECT', objectId: o.id, rotation: [0, t, 0] }])
      : pos.some((v, i) => v !== o.transform.position[i]) && useScene.getState().dispatch([{ op: 'MOVE_OBJECT', objectId: o.id, position: pos }]);
    if (!done) {
      target.current.position.set(x, y, z);
      target.current.rotation.set(0, turn, 0);
      live();
    }
  };
  return (
    <>
      <group ref={target} />
      {ready && (
        <TransformControls object={target} mode={mode} size={0.75} showX={mode === 'translate'} showZ={mode === 'translate'} showY
          rotationSnap={Math.PI / 36} onObjectChange={live} onMouseUp={commit} />
      )}
    </>
  );
}
