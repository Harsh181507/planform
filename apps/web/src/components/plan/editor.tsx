'use client';
import { isPhotoMode, type PlanDto, type PlanPoint } from '@planform/contracts';
import { checkPlan, findRooms, removeElement } from '@planform/plan-geometry';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BoxSelect, Cuboid, DoorOpen, Minus, MousePointer2, Redo2, Ruler, Undo2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { api, ApiFailure } from '@/lib/api';
import { cn } from '@/lib/cn';
import { qk } from '@/lib/hooks';
import { usePlan, type Tool } from '@/lib/plan-store';
import { useAutosave } from '@/lib/use-autosave';
import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from '../ui/dialog';
import { PlanCanvas } from './canvas';
import { PlanPanel } from './panel';

const TOOLS: { id: Tool; label: string; hint: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'select', label: 'Select', hint: 'Click to select. Drag walls, ends and openings. Drag empty space to pan, scroll to zoom.', icon: MousePointer2 },
  { id: 'wall', label: 'Wall', hint: 'Click to start a wall, click again for each corner. Enter finishes.', icon: Minus },
  { id: 'door', label: 'Door', hint: 'Click a wall to add a door.', icon: DoorOpen },
  { id: 'window', label: 'Window', hint: 'Click a wall to add a window.', icon: BoxSelect },
  { id: 'void', label: 'Passage', hint: 'Click a wall to add an open passage.', icon: Cuboid },
  { id: 'scale', label: 'Scale', hint: 'Click both ends of a distance you know.', icon: Ruler },
];

export function PlanEditor({ plan, onReadAgain }: { plan: PlanDto; onReadAgain: () => void }) {
  const id = plan.projectId;
  const s = usePlan();
  const router = useRouter(), qc = useQueryClient();
  const [opacity, setOpacity] = useState(isPhotoMode(plan.mode) ? 0.9 : 0.55);
  const [scaleLine, setScaleLine] = useState<[PlanPoint, PlanPoint] | null>(null);
  const { flush, error, pending } = useAutosave(id);

  // Load once per reading of the plan. Later copies of the same plan are echoes of our own saves.
  const loaded = s.projectId === id && s.imageWidth === plan.imageWidth && s.revision >= plan.revision;
  useEffect(() => {
    if (!loaded) usePlan.getState().load(plan);
  }, [loaded, plan]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, select, textarea, [role=dialog]')) return;
      const st = usePlan.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo(); else st.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selected) {
        e.preventDefault();
        st.change({ geometry: removeElement(st.geometry, st.selected) });
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  // Finding rooms may lag a frame behind a drag without anyone noticing.
  const geometry = useDeferredValue(s.geometry);
  const rooms = useMemo(() => findRooms(geometry.walls, s.labels), [geometry, s.labels]);
  const issues = useMemo(() => (s.settings ? checkPlan(geometry, s.settings) : []), [geometry, s.settings]);
  const badIds = useMemo(() => new Set(issues.flatMap((i) => (i.elementId ? [i.elementId] : []))), [issues]);

  const build = useMutation({
    mutationFn: async () => {
      await flush();
      return api.buildPlan(id, usePlan.getState().revision);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: qk.project(id) });
      router.push(`/projects/${id}/model`);
    },
  });
  const reset = useMutation({
    mutationFn: async () => {
      await flush();
      return api.resetPlan(id, usePlan.getState().revision);
    },
    onSuccess: (p) => { qc.setQueryData(qk.plan(id), p); usePlan.getState().load(p); },
  });
  const reload = async () => {
    const p = await api.plan(id);
    qc.setQueryData(qk.plan(id), p);
    usePlan.getState().load(p);
  };
  if (!loaded || !s.settings) return <p className="text-muted">Opening the plan</p>;

  const photo = plan.photo;
  const blocked = !s.calibration && !photo ? 'Set the scale first' : issues.length ? 'Fix the marked problems first' : null;
  const failure = build.error ?? reset.error;
  const tool = TOOLS.find((t) => t.id === s.tool)!;
  return (
    <div className="grid overflow-hidden lg:h-[calc(100dvh-15.5rem)] lg:min-h-[34rem] rounded-md border border-line bg-panel lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid min-h-0 grid-rows-[auto_22rem_auto] lg:grid-rows-[auto_minmax(0,1fr)_auto]">
        <div role="toolbar" aria-label="Plan tools" className="flex flex-wrap items-center gap-1 border-b border-line p-2">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" aria-pressed={s.tool === t.id} onClick={() => { s.setTool(t.id); setScaleLine(null); }}
              className={cn('inline-flex h-8 items-center gap-1.5 rounded-sm px-2.5 text-sm text-muted hover:bg-raised hover:text-text', s.tool === t.id && 'bg-raised text-trace')}>
              <t.icon className="size-4" />{t.label}
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-line" aria-hidden />
          <Button variant="ghost" size="icon" aria-label="Undo" disabled={!s.past.length} onClick={s.undo}><Undo2 /></Button>
          <Button variant="ghost" size="icon" aria-label="Redo" disabled={!s.future.length} onClick={s.redo}><Redo2 /></Button>
          <label className="ml-auto flex items-center gap-2 text-sm text-muted">{photo ? 'Photos' : 'Drawing'}
            <input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="w-24 accent-trace" />
          </label>
        </div>
        <PlanCanvas photo={isPhotoMode(plan.mode)} imageUrl={`/api/v1/projects/${id}/plan/image?r=${plan.assetId}-${plan.imageWidth}-${plan.imageHeight}-${plan.rotationDegrees}-${plan.detected.walls[0]?.id ?? ''}`} imageOpacity={opacity} rooms={rooms} badIds={badIds}
          scaleLine={scaleLine} onScaleLine={(a, b) => { if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= 10) setScaleLine([a, b]); }} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line px-3 py-2 text-sm text-muted">
          <span>{tool.hint}</span>
          <span role="status" data-testid="save-state">{error ? '' : pending ? 'Saving' : 'Saved'}</span>
        </div>
      </div>
      <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto] border-t border-line lg:border-l lg:border-t-0">
        <PlanPanel photo={photo} rooms={rooms} issues={issues} warnings={plan.warnings} scaleLine={scaleLine} setScaleLine={setScaleLine} />
        <div className="grid gap-3 border-t border-line p-4">
          {error && (
            <p role="alert" className="text-sm text-bad">
              {error.message}{' '}
              {error.code === 'REVISION_CONFLICT' && <button type="button" className="underline underline-offset-4" onClick={() => void reload()}>Reload plan</button>}
            </p>
          )}
          {failure && !(error && failure === error) && (
            <p role="alert" className="text-sm text-bad">{failure instanceof ApiFailure ? failure.message : 'Something went wrong. Try again.'}</p>
          )}
          <Button disabled={!!blocked || build.isPending} onClick={() => build.mutate()}>{build.isPending ? 'Building' : 'Build 3D model'}</Button>
          {blocked ? <p className="text-sm text-muted">{blocked}</p> : photo && !s.calibration && <p className="text-sm text-trace">Sizes are estimates. Mark one distance you measured to make them real.</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Confirm title="Undo all corrections?" text="Walls, openings and room names go back to what was detected. The scale and heights stay." action="Undo all" onConfirm={() => reset.mutate()}>Undo all corrections</Confirm>
            <Confirm title={photo ? 'Read the photos again?' : 'Read the plan again?'} text="A new reading replaces this and everything you corrected. 3D models you have built stay." action="Choose files" onConfirm={onReadAgain}>Read again</Confirm>
          </div>
        </div>
      </div>
    </div>
  );
}

function Confirm({ title, text, action, onConfirm, children }: { title: string; text: string; action: string; onConfirm: () => void; children: React.ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger className="text-muted underline decoration-line-strong underline-offset-4 hover:text-text">{children}</DialogTrigger>
      <DialogContent title={title} description={text}>
        <div className="flex justify-end gap-3">
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <DialogClose asChild><Button variant="danger" onClick={onConfirm}>{action}</Button></DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
