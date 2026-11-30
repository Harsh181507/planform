'use client';
import { CATALOG } from '@planform/scene-geometry';
import { interiorPoint } from '@planform/plan-geometry';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { useScene, type Selection } from '@/lib/scene-store';
import { addItem, DRAG_TYPE } from './viewport';

function Row({ s, label, depth = 0 }: { s: NonNullable<Selection>; label: string; depth?: number }) {
  const on = useScene((x) => x.selected?.id === s.id), select = useScene((x) => x.select);
  return (
    <button type="button" aria-pressed={on} onClick={() => select(s)} style={{ paddingLeft: `${0.75 + depth * 0.9}rem` }}
      className={cn('block w-full truncate rounded-sm py-1 pr-2 text-left text-sm text-muted hover:bg-raised hover:text-text', on && 'bg-raised text-trace')}>{label}</button>
  );
}

function Group({ title, count, children, start = false }: { title: string; count: number; children: React.ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <section>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-sm font-medium hover:text-trace">
        <ChevronRight className={cn('size-4 transition-transform', open && 'rotate-90')} />{title}<span className="ml-auto pr-1 font-normal text-muted">{count}</span>
      </button>
      {open && <div className="px-1 pb-2">{children}</div>}
    </section>
  );
}

const KIND = { door: 'Door', window: 'Window', void: 'Passage' } as const;

export function Hierarchy() {
  const scene = useScene((s) => s.scene!);
  const [tab, setTab] = useState<'scene' | 'add'>('scene');
  const outside = scene.objects.filter((o) => !o.roomId);
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <div role="tablist" aria-label="Scene" className="flex border-b border-line">
        {(['scene', 'add'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn('flex-1 py-2.5 text-sm text-muted hover:text-text', tab === t && 'border-b-2 border-trace text-text')}>{t === 'scene' ? 'In the scene' : 'Add furniture'}</button>
        ))}
      </div>
      <div className="overflow-y-auto py-2" role="tabpanel">
        {tab === 'add' ? <Shop /> : <>
          <Group title="Rooms" count={scene.rooms.length} start>
            {scene.rooms.map((r) => (
              <div key={r.id}>
                <Row s={{ kind: 'room', id: r.id }} label={r.name} />
                {scene.objects.filter((o) => o.roomId === r.id).map((o) => <Row key={o.id} s={{ kind: 'object', id: o.id }} label={o.name} depth={1} />)}
              </div>
            ))}
            {outside.map((o) => <Row key={o.id} s={{ kind: 'object', id: o.id }} label={`${o.name}, outside`} />)}
          </Group>
          <Group title="Walls" count={scene.walls.length}>
            {scene.walls.map((w, i) => (
              <div key={w.id}>
                <Row s={{ kind: 'wall', id: w.id }} label={`Wall ${i + 1}, ${Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]).toFixed(2)} m`} />
                {scene.openings.filter((o) => o.wallId === w.id).map((o) => <Row key={o.id} s={{ kind: 'opening', id: o.id }} label={`${KIND[o.kind]}, ${o.width.value.toFixed(2)} m`} depth={1} />)}
              </div>
            ))}
          </Group>
          <Group title="Floors and ceilings" count={scene.slabs.length}>
            {scene.slabs.map((b) => <Row key={b.id} s={{ kind: 'slab', id: b.id }} label={`${b.kind === 'floor' ? 'Floor' : 'Ceiling'}, ${scene.rooms.find((r) => r.id === b.roomId)?.name ?? ''}`} />)}
          </Group>
          <Group title="Lamps" count={scene.lights.filter((l) => l.kind === 'point').length}>
            {scene.lights.filter((l) => l.kind === 'point').map((l) => <Row key={l.id} s={{ kind: 'light', id: l.id }} label={l.name} />)}
          </Group>
        </>}
      </div>
    </div>
  );
}

function Shop() {
  const scene = useScene((s) => s.scene!), selected = useScene((s) => s.selected);
  const place = (id: string) => {
    const room = scene.rooms.find((r) => r.id === selected?.id) ?? scene.rooms.find((r) => r.id === scene.objects.find((o) => o.id === selected?.id)?.roomId) ?? scene.rooms[0];
    addItem(id, room ? interiorPoint(room.boundary) : [0, 0]);
  };
  return (
    <div className="grid gap-1 px-2">
      <p className="px-2 pb-2 text-sm text-muted">Drag into the view, or click to place in the selected room.</p>
      {CATALOG.map((i) => (
        <button key={i.id} type="button" draggable onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, i.id); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => place(i.id)}
          className="flex cursor-grab items-center justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-raised">
          <span>{i.name}</span><span className="shrink-0 text-muted tabular-nums">{i.size.width.toFixed(2)} × {i.size.depth.toFixed(2)}</span>
        </button>
      ))}
    </div>
  );
}
