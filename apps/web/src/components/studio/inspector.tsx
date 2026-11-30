'use client';
import { catalogItem, newSceneId, objectConflicts } from '@planform/scene-geometry';
import { signedArea, type Measured, type SceneLight, type SceneOperation } from '@planform/scene-schema';
import { Copy, Move, RotateCw, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '@/lib/cn';
import { useScene } from '@/lib/scene-store';
import { Button } from '../ui/button';
import { FinishPicker } from './finish-picker';
import { DEFAULT_AMBIENT, DEFAULT_SUN, lightOf } from './lights';
import { BUILTIN } from './materials';
import { NumberField } from './number-field';

const user = (value: number): Measured => ({ value, source: 'user', confidence: 1 });
const note = (m: Measured) => (m.source === 'default' || m.source === 'estimated' ? 'Assumed' : undefined);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="grid gap-3 border-b border-line p-4"><h2 className="text-base">{title}</h2>{children}</section>;
}

export function Inspector() {
  const selected = useScene((s) => s.selected);
  return (
    <>
      {selected?.kind === 'object' && <ObjectPanel id={selected.id} />}
      {selected?.kind === 'wall' && <WallPanel id={selected.id} />}
      {selected?.kind === 'opening' && <OpeningPanel id={selected.id} />}
      {selected?.kind === 'slab' && <SlabPanel id={selected.id} />}
      {selected?.kind === 'room' && <RoomPanel id={selected.id} />}
      {selected?.kind === 'light' && <LightPanel id={selected.id} />}
      {!selected && <p className="border-b border-line p-4 text-sm text-muted">Select something in the view or the list to see and change it.</p>}
      <Lighting />
    </>
  );
}

function ObjectPanel({ id }: { id: string }) {
  const { scene, dispatch, gizmo, set, select } = useScene();
  const o = scene!.objects.find((x) => x.id === id), item = catalogItem(o?.catalogItemId ?? null);
  const hits = useMemo(() => objectConflicts(scene!, id), [scene, id]);
  if (!o || !item) return null;
  const [x, y, z] = o.transform.position;
  const move = (p: [number, number, number]) => dispatch([{ op: 'MOVE_OBJECT', objectId: id, position: p }]);
  const d = { width: o.dimensions.width.value, height: o.dimensions.height.value, depth: o.dimensions.depth.value };
  const copy = () => {
    const twin = { ...o, id: newSceneId('obj'), transform: { ...o.transform, position: [x + 0.3, y, z + 0.3] as [number, number, number] } };
    if (dispatch([{ op: 'ADD_OBJECT', object: twin }])) select({ kind: 'object', id: twin.id });
  };
  const room = scene!.rooms.find((r) => r.id === o.roomId)?.name;
  return (
    <Section title={o.name}>
      <p className="text-sm text-muted">{room ? `In ${room}` : 'Outside every room'}</p>
      {hits.walls.length > 0 && <p className="text-sm text-bad">Stands in a wall.</p>}
      {hits.objects.length > 0 && <p className="text-sm text-trace">Overlaps {hits.objects.map((h) => scene!.objects.find((q) => q.id === h)?.name).join(', ')}.</p>}
      <div className="flex gap-1">
        <Button size="sm" variant="ghost" aria-pressed={gizmo === 'translate'} className={cn(gizmo === 'translate' && 'bg-raised text-trace')} onClick={() => set({ gizmo: 'translate' })}><Move />Move</Button>
        <Button size="sm" variant="ghost" aria-pressed={gizmo === 'rotate'} className={cn(gizmo === 'rotate' && 'bg-raised text-trace')} onClick={() => set({ gizmo: 'rotate' })}><RotateCw />Turn</Button>
      </div>
      <NumberField label="Across" value={x} onCommit={(v) => move([v, y, z])} />
      <NumberField label="Along" value={z} onCommit={(v) => move([x, y, v])} />
      <NumberField label="Above floor" value={y} min={0} max={20} onCommit={(v) => move([x, v, z])} />
      <NumberField label="Turned" unit="°" digits={0} min={-360} max={360} value={(o.transform.rotation[1] * 180) / Math.PI} onCommit={(v) => dispatch([{ op: 'ROTATE_OBJECT', objectId: id, rotation: [0, (v * Math.PI) / 180, 0] }])} />
      {(['width', 'depth', 'height'] as const).map((k) => (
        <NumberField key={k} label={k === 'width' ? 'Width' : k === 'depth' ? 'Depth' : 'Height'} value={d[k]} min={item.minSize[k]} max={item.maxSize[k]} digits={item.size[k] < 0.05 ? 3 : 2}
          onCommit={(v) => dispatch([{ op: 'RESIZE_OBJECT', objectId: id, dimensions: { ...d, [k]: v } }])} />
      ))}
      {Object.entries(item.slots).map(([slot, s]) => (
        <FinishPicker key={slot} label={s.label} current={o.materials[slot] ?? null} fallback={s.color} targets={[{ kind: 'object', id, slot }]} />
      ))}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={copy}><Copy />Duplicate</Button>
        <Button size="sm" variant="danger" onClick={() => dispatch([{ op: 'REMOVE_OBJECT', objectId: id }])}><Trash2 />Remove</Button>
      </div>
    </Section>
  );
}

function WallPanel({ id }: { id: string }) {
  const { scene, dispatch } = useScene();
  const w = scene!.walls.find((x) => x.id === id);
  if (!w) return null;
  const both = (['left', 'right'] as const).map((side) => ({ kind: 'wall' as const, id, side }));
  const all = scene!.walls.flatMap((q) => (['left', 'right'] as const).map((side) => ({ kind: 'wall' as const, id: q.id, side })));
  return (
    <Section title="Wall">
      <p className="text-sm text-muted">{Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]).toFixed(2)} m long. Move walls in the plan.</p>
      <NumberField label="Thickness" value={w.thickness.value} min={0.03} max={2} onCommit={(v) => dispatch([{ op: 'UPDATE_WALL', wallId: id, thickness: user(v) }])} />
      <NumberField label="Height" note={note(w.height)} value={w.height.value} min={0.3} max={20} onCommit={(v) => dispatch([{ op: 'UPDATE_WALL', wallId: id, height: user(v) }])} />
      <FinishPicker label="Left side" current={w.materials.left} fallback={BUILTIN.wall.baseColor} targets={[both[0]!]} />
      <FinishPicker label="Right side" current={w.materials.right} fallback={BUILTIN.wall.baseColor} targets={[both[1]!]} />
      <FinishPicker label="All walls" current={w.materials.left} fallback={BUILTIN.wall.baseColor} targets={all} />
    </Section>
  );
}

function OpeningPanel({ id }: { id: string }) {
  const { scene, dispatch } = useScene();
  const o = scene!.openings.find((x) => x.id === id);
  if (!o) return null;
  type Patch = Extract<SceneOperation, { op: 'UPDATE_OPENING' }>['patch'];
  const up = (patch: Patch) => dispatch([{ op: 'UPDATE_OPENING', openingId: id, patch }]);
  return (
    <Section title={o.kind === 'void' ? 'Open passage' : o.kind === 'door' ? 'Door' : 'Window'}>
      <NumberField label="Width" value={o.width.value} min={0.1} max={20} onCommit={(v) => up({ width: user(v) })} />
      <NumberField label="Height" note={note(o.height)} value={o.height.value} min={0.1} max={20} onCommit={(v) => up({ height: user(v) })} />
      <NumberField label="Above floor" note={note(o.sillHeight)} value={o.sillHeight.value} min={0} max={20} onCommit={(v) => up({ sillHeight: user(v) })} />
      <NumberField label="From wall start" value={o.offset.value} min={0} onCommit={(v) => up({ offset: user(v) })} />
      <Button size="sm" variant="danger" className="justify-self-start" onClick={() => dispatch([{ op: 'REMOVE_OPENING', openingId: id }])}><Trash2 />Fill in</Button>
    </Section>
  );
}

function SlabPanel({ id }: { id: string }) {
  const { scene } = useScene();
  const b = scene!.slabs.find((x) => x.id === id);
  if (!b) return null;
  const name = scene!.rooms.find((r) => r.id === b.roomId)?.name;
  const same = scene!.slabs.filter((x) => x.kind === b.kind).map((x) => ({ kind: 'slab' as const, id: x.id }));
  return (
    <Section title={`${b.kind === 'floor' ? 'Floor' : 'Ceiling'}${name ? `, ${name}` : ''}`}>
      <FinishPicker label="Finish" current={b.materialId} fallback={BUILTIN[b.kind].baseColor} targets={[{ kind: 'slab', id }]} />
      <FinishPicker label={b.kind === 'floor' ? 'All floors' : 'All ceilings'} current={b.materialId} fallback={BUILTIN[b.kind].baseColor} targets={same} />
    </Section>
  );
}

function RoomPanel({ id }: { id: string }) {
  const { scene, dispatch } = useScene();
  const r = scene!.rooms.find((x) => x.id === id);
  if (!r) return null;
  const slab = (kind: 'floor' | 'ceiling') => scene!.slabs.find((b) => b.roomId === id && b.kind === kind);
  return (
    <Section title={r.name}>
      <label className="grid gap-1.5 text-sm">Name
        <input key={r.name} defaultValue={r.name} maxLength={120} className="h-8 rounded-sm border border-line-strong bg-board px-2" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }}
          onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== r.name) dispatch([{ op: 'UPDATE_ROOM', roomId: id, patch: { name } }]); }} />
      </label>
      <p className="text-sm text-muted">About {Math.abs(signedArea(r.boundary)).toFixed(1)} m² to the middle of its walls</p>
      {(['floor', 'ceiling'] as const).map((k) => { const b = slab(k); return b && <FinishPicker key={k} label={k === 'floor' ? 'Floor' : 'Ceiling'} current={b.materialId} fallback={BUILTIN[k].baseColor} targets={[{ kind: 'slab', id: b.id }]} />; })}
    </Section>
  );
}

function LightPanel({ id }: { id: string }) {
  const { scene, dispatch } = useScene();
  const l = scene!.lights.find((x) => x.id === id);
  if (!l?.position) return null;
  const [x, y, z] = l.position;
  const up = (p: Partial<SceneLight>, key?: string) => dispatch([{ op: 'UPDATE_LIGHTING', light: { ...l, ...p } }], key);
  return (
    <Section title={l.name}>
      <Slider label="Brightness" value={l.intensity} max={60} onChange={(v) => up({ intensity: v }, `li-${id}`)} />
      <Color label="Color" value={l.color} onChange={(v) => up({ color: v }, `lc-${id}`)} />
      <NumberField label="Across" value={x} onCommit={(v) => up({ position: [v, y, z] })} />
      <NumberField label="Along" value={z} onCommit={(v) => up({ position: [x, y, v] })} />
      <NumberField label="Above floor" value={y} min={0} max={20} onCommit={(v) => up({ position: [x, v, z] })} />
      <Button size="sm" variant="danger" className="justify-self-start" onClick={() => dispatch([{ op: 'REMOVE_LIGHT', lightId: id }])}><Trash2 />Remove</Button>
    </Section>
  );
}

function Lighting() {
  const { scene, dispatch, select } = useScene();
  const sun = lightOf(scene!, DEFAULT_SUN), ambient = lightOf(scene!, DEFAULT_AMBIENT);
  const [x, y, z] = sun.position ?? [0, 1, 0];
  const flat = Math.hypot(x, z), turn = ((Math.atan2(x, z) * 180) / Math.PI + 360) % 360, up = (Math.atan2(y, flat) * 180) / Math.PI;
  const set = (light: SceneLight, key: string) => dispatch([{ op: 'UPDATE_LIGHTING', light }], key);
  const aim = (t: number, e: number, key: string) => {
    const a = (t * Math.PI) / 180, h = (e * Math.PI) / 180;
    set({ ...sun, position: [Math.sin(a) * Math.cos(h), Math.sin(h), Math.cos(a) * Math.cos(h)] }, key);
  };
  const addLamp = () => {
    const room = scene!.rooms.find((r) => r.id === scene!.objects.find((o) => o.id === useScene.getState().selected?.id)?.roomId) ?? scene!.rooms[0];
    if (!room) return;
    const n = room.boundary.length, cx = room.boundary.reduce((s, p) => s + p[0], 0) / n, cz = room.boundary.reduce((s, p) => s + p[1], 0) / n;
    const id = newSceneId('light'), top = scene!.levels[0]!.height.value;
    if (dispatch([{ op: 'UPDATE_LIGHTING', light: { id, layer: 'decorative', name: `Lamp, ${room.name}`, kind: 'point', color: '#ffd9a8', intensity: 12, position: [cx, top - 0.35, cz], target: null, castShadow: false } }])) select({ kind: 'light', id });
  };
  return (
    <Section title="Lighting">
      <Slider label="Daylight" value={ambient.intensity} max={4} onChange={(v) => set({ ...ambient, intensity: v }, 'ambient')} />
      <Slider label="Sun" value={sun.intensity} max={6} onChange={(v) => set({ ...sun, intensity: v }, 'sun')} />
      <Slider label="Sun direction" value={turn} max={360} step={1} onChange={(v) => aim(v, up, 'sun-turn')} />
      <Slider label="Sun height" value={up} min={5} max={85} step={1} onChange={(v) => aim(turn, v, 'sun-up')} />
      <Color label="Sun color" value={sun.color} onChange={(v) => set({ ...sun, color: v }, 'sun-color')} />
      <Button size="sm" variant="outline" className="justify-self-start" onClick={addLamp}>Add a lamp</Button>
    </Section>
  );
}

function Slider({ label, value, onChange, min = 0, max, step = 0.05 }: { label: string; value: number; onChange: (v: number) => void; min?: number; max: number; step?: number }) {
  return (
    <label className="grid grid-cols-[1fr_8rem] items-center gap-3 text-sm">{label}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-trace" />
    </label>
  );
}
function Color({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">{label}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-14 rounded-sm border border-line-strong bg-board" />
    </label>
  );
}
