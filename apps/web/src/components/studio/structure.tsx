'use client';
import type { Opening, Slab, Wall } from '@planform/scene-schema';
import { openingBoxes, wallMesh, wallSpans, type Span } from '@planform/scene-geometry';
import type { ThreeEvent } from '@react-three/fiber';
import { memo, useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, ExtrudeGeometry, Path, Shape } from 'three';
import { useScene, type Selection } from '@/lib/scene-store';
import { Outline } from './outline';
import { BUILTIN, useMaterials } from './materials';

const NONE: Opening[] = [];
const CLICK_PX = 5;
/** A click, and not the end of a camera drag. */
export function pick(e: ThreeEvent<MouseEvent>, s: NonNullable<Selection>) {
  if (e.delta > CLICK_PX) return;
  e.stopPropagation();
  useScene.getState().select(s);
}

export function Structure() {
  const walls = useScene((s) => s.scene!.walls), openings = useScene((s) => s.scene!.openings), slabs = useScene((s) => s.scene!.slabs);
  const mode = useScene((s) => s.walls), ceilings = useScene((s) => s.ceilings), view = useScene((s) => s.view), selected = useScene((s) => s.selected);
  const spans = useMemo(() => wallSpans(walls), [walls]);
  const byWall = useMemo(() => {
    const m = new Map<string, Opening[]>();
    for (const o of openings) m.set(o.wallId, [...(m.get(o.wallId) ?? []), o]);
    return m;
  }, [openings]);
  const walk = view === 'walk';
  const showWalls = view !== 'orbit' || mode !== 'hidden', showCeilings = walk || (ceilings && view !== 'top');
  return (
    <>
      <group name="walls" visible={showWalls}>
        {walls.map((w) => <WallMesh key={w.id} wall={w} openings={byWall.get(w.id) ?? NONE} span={spans.get(w.id)!} selected={selected?.id === w.id} pickable={showWalls} />)}
        {openings.map((o) => {
          const w = walls.find((x) => x.id === o.wallId);
          return w && <OpeningMesh key={o.id} opening={o} wall={w} open={walk} selected={selected?.id === o.id} pickable={showWalls} />;
        })}
      </group>
      {slabs.map((b) => (b.kind === 'floor' || showCeilings) && <SlabMesh key={b.id} slab={b} selected={selected?.id === b.id} />)}
    </>
  );
}

const WallMesh = memo(function WallMesh({ wall, openings, span, selected, pickable }: { wall: Wall; openings: Opening[]; span: Span; selected: boolean; pickable: boolean }) {
  const material = useMaterials();
  const { from, to } = span;
  // Openings arrive as a new array whenever any opening changes, so compare what matters.
  const shape = JSON.stringify(openings.map((o) => [o.offset.value, o.width.value, o.height.value, o.sillHeight.value]));
  const geometry = useMemo(() => {
    const d = wallMesh(wall, openings, { from, to });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(d.positions, 3));
    g.setAttribute('normal', new BufferAttribute(d.normals, 3));
    g.setAttribute('uv', new BufferAttribute(d.uvs, 2));
    d.groups.forEach((x, i) => g.addGroup(x.start, x.count, i));
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wall.start, wall.end, wall.thickness, wall.height, wall.baseElevation, shape, from, to]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} material={[material(wall.materials.left, BUILTIN.wall, true), material(wall.materials.right, BUILTIN.wall, true)]} castShadow receiveShadow
      onClick={pickable ? (e) => pick(e, { kind: 'wall', id: wall.id }) : undefined} name={wall.id}>
      {selected && <Outline geometry={geometry} />}
    </mesh>
  );
});

const OpeningMesh = memo(function OpeningMesh({ opening, wall, open, selected, pickable }: { opening: Opening; wall: Wall; open: boolean; selected: boolean; pickable: boolean }) {
  const material = useMaterials();
  const boxes = useMemo(() => openingBoxes(opening, wall, open), [opening, wall, open]);
  return (
    <group name={opening.id} onClick={pickable ? (e) => pick(e, { kind: 'opening', id: opening.id }) : undefined}>
      {boxes.map((b, i) => (
        <mesh key={i} position={b.center} rotation={[0, b.turn, 0]} material={material(null, BUILTIN[b.part], true)} castShadow={b.part !== 'glass'} receiveShadow>
          <boxGeometry args={b.size} />
        </mesh>
      ))}
      {selected && boxes[0] && (() => {
        const w = opening.width.value, h = opening.height.value, s = openingBoxes({ ...opening, kind: 'door' }, wall)[0]!;
        return <mesh position={s.center} rotation={[0, s.turn, 0]} raycast={() => null}><boxGeometry args={[w, h, wall.thickness.value + 0.04]} /><meshBasicMaterial color="#e4cb8c" transparent opacity={0.25} depthWrite={false} /></mesh>;
      })()}
    </group>
  );
});

const SlabMesh = memo(function SlabMesh({ slab, selected }: { slab: Slab; selected: boolean }) {
  const material = useMaterials();
  const geometry = useMemo(() => {
    const s = new Shape();
    slab.polygon.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    (s as Path).closePath();
    const g = new ExtrudeGeometry(s, { depth: slab.thickness.value, bevelEnabled: false });
    // Shapes are drawn in XY and extruded along Z. Laying them down puts the extrusion along Y.
    g.rotateX(-Math.PI / 2);
    return g;
  }, [slab.polygon, slab.thickness]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const y = slab.elevation.value - (slab.kind === 'floor' ? slab.thickness.value : 0);
  return (
    <mesh geometry={geometry} position={[0, y, 0]} material={material(slab.materialId, BUILTIN[slab.kind])} receiveShadow castShadow={slab.kind === 'ceiling'}
      onClick={(e) => pick(e, { kind: 'slab', id: slab.id })} name={slab.id}>
      {selected && <Outline geometry={geometry} />}
    </mesh>
  );
});
