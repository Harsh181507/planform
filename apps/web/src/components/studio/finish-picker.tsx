'use client';
import type { SceneOperation } from '@planform/scene-schema';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { FINISHES, finishMaterial } from '@planform/scene-geometry';
import { useScene } from '@/lib/scene-store';
import { Button } from '../ui/button';

type Target = Extract<SceneOperation, { op: 'CHANGE_MATERIAL' }>['target'];

export function FinishPicker({ label, targets, current, fallback }: { label: string; targets: Target[]; current: string | null; fallback: string }) {
  const { scene, dispatch } = useScene();
  const [open, setOpen] = useState(false);
  const mat = scene!.materials.find((m) => m.id === current);
  const use = (id: string | null, before: SceneOperation[] = []) =>
    dispatch([...before, ...targets.map((target) => ({ op: 'CHANGE_MATERIAL' as const, target, materialId: id }))]);
  const choose = (f: (typeof FINISHES)[number]) => {
    const same = scene!.materials.find((m) => m.name === f.name && m.baseColor === f.baseColor);
    if (same) return use(same.id);
    const m = finishMaterial(f);
    return use(m.id, [{ op: 'ADD_MATERIAL', material: m }]);
  };
  return (
    <div className="grid gap-2 text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center justify-between gap-3 rounded-sm py-1 text-left hover:text-trace">
        <span>{label}</span>
        <span className="flex min-w-0 items-center gap-2 text-muted"><span className="truncate">{mat?.name ?? 'Default'}</span><span className="size-5 shrink-0 rounded-sm border border-line-strong" style={{ background: mat?.baseColor ?? fallback }} /></span>
      </button>
      {open && (
        <div className="grid gap-3 rounded-sm border border-line bg-board p-3">
          <div className="grid grid-cols-8 gap-1.5">
            {FINISHES.map((f) => (
              <button key={f.name} type="button" title={f.name} aria-label={f.name} aria-pressed={mat?.name === f.name} onClick={() => choose(f)}
                className={cn('aspect-square rounded-sm border border-line-strong', mat?.name === f.name && 'outline-2 outline-trace')} style={{ background: f.baseColor }} />
            ))}
          </div>
          {mat && <>
            <label className="flex items-center justify-between gap-3">Color
              <input type="color" value={mat.baseColor} onChange={(e) => dispatch([{ op: 'UPDATE_MATERIAL', materialId: mat.id, patch: { baseColor: e.target.value } }], `color-${mat.id}`)} className="h-8 w-14 rounded-sm border border-line-strong bg-board" />
            </label>
            <label className="grid grid-cols-[1fr_7rem] items-center gap-3">Roughness
              <input type="range" min={0} max={1} step={0.01} value={mat.roughness} className="accent-trace"
                onChange={(e) => dispatch([{ op: 'UPDATE_MATERIAL', materialId: mat.id, patch: { roughness: Number(e.target.value) } }], `rough-${mat.id}`)} />
            </label>
            <p className="text-muted">Changes everything that uses {mat.name}.</p>
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => use(null)}>Back to default</Button>
          </>}
        </div>
      )}
    </div>
  );
}
