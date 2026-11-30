'use client';
import { isTerminal, type ProjectDto, type WorkingSceneDto } from '@planform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Footprints, Maximize, Orbit, Redo2, Save, Square, Undo2, WandSparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, exportUrl, type ApiFailure } from '@/lib/api';
import { cn } from '@/lib/cn';
import { qk, useJobs } from '@/lib/hooks';
import { useScene, type View, type WallMode } from '@/lib/scene-store';
import { useSceneSync } from '@/lib/use-scene-sync';
import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent } from '../ui/dialog';
import { Assistant } from './assistant';
import { Hierarchy } from './hierarchy';
import { Inspector } from './inspector';
import { Viewport } from './viewport';

const VIEWS: { id: View; label: string; icon: React.ComponentType }[] = [
  { id: 'orbit', label: 'Outside', icon: Orbit }, { id: 'top', label: 'Top', icon: Square }, { id: 'walk', label: 'Walkthrough', icon: Footprints },
];

export default function Studio({ project, initial }: { project: ProjectDto; initial: WorkingSceneDto }) {
  const ready = useScene((s) => s.projectId === project.id && s.scene !== null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    useScene.getState().load(project.id, initial);
    setLoaded(true);
  }, [project.id, initial]);
  if (!loaded || !ready) return <p className="p-8 text-muted">Opening the scene</p>;
  return <Workbench project={project} />;
}

function Workbench({ project }: { project: ProjectDto }) {
  const id = project.id;
  const s = useScene();
  const { flush, error, stuck, reload, pending } = useSceneSync(id);
  const stage = useRef<HTMLDivElement>(null);
  const walking = s.view === 'walk';
  const [assistant, setAssistant] = useState(false);
  const previewing = s.held !== null;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea, [role=dialog]')) return;
      const st = useScene.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) st.redo(); else st.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        st.redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selected && st.view !== 'walk') {
        // Only furniture and lamps. Filling in a door should be a decision.
        if (st.selected.kind === 'object') st.dispatch([{ op: 'REMOVE_OBJECT', objectId: st.selected.id }]);
        if (st.selected.kind === 'light') st.dispatch([{ op: 'REMOVE_LIGHT', lightId: st.selected.id }]);
      } else if (e.key === 'Escape' && !document.pointerLockElement) {
        if (st.view === 'walk') st.set({ view: 'orbit' }); else st.select(null);
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const problem = error ?? null;
  return (
    <div className="grid h-dvh grid-rows-[auto_minmax(0,1fr)_auto] bg-panel">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-3 py-2">
        <Link href={`/projects/${id}/model`} className="flex min-w-0 items-center gap-2 text-muted hover:text-text" aria-label="Back to the project"><ArrowLeft className="size-4 shrink-0" /><span className="max-w-56 truncate text-text">{project.projectName}</span></Link>
        <div role="group" aria-label="View" className="flex flex-wrap gap-1">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" aria-pressed={s.view === v.id} onClick={() => s.set({ view: v.id })}
              className={cn('inline-flex h-8 items-center gap-1.5 rounded-sm px-2.5 text-sm text-muted hover:bg-raised hover:text-text [&_svg]:size-4', s.view === v.id && 'bg-raised text-trace')}><v.icon />{v.label}</button>
          ))}
        </div>
        {!walking && (
          <div className="flex items-center gap-3 text-sm text-muted">
            <label className={cn("flex items-center gap-2", s.view === "top" && "hidden")}>Walls
              <select value={s.walls} onChange={(e) => s.set({ walls: e.target.value as WallMode })} className="h-8 rounded-sm border border-line-strong bg-board px-2">
                <option value="full">Full</option><option value="low">Cut low</option><option value="hidden">Hidden</option>
              </select>
            </label>
            {s.view === 'orbit' && <label className="flex items-center gap-2"><input type="checkbox" checked={s.ceilings} onChange={(e) => s.set({ ceilings: e.target.checked })} className="size-4 accent-trace" />Ceilings</label>}
            {project.sourceType === 'ROOM_PHOTOS' && <label className="flex items-center gap-2"><input type="checkbox" checked={s.photo} onChange={(e) => s.set({ photo: e.target.checked })} className="size-4 accent-trace" />Photos</label>}
          </div>
        )}
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
          <Button size="sm" variant={assistant ? 'primary' : 'outline'} aria-pressed={assistant} onClick={() => { if (walking) { s.set({ view: 'orbit' }); setAssistant(true); } else setAssistant(!assistant); }}><WandSparkles />Design assistant</Button>
          <Button variant="ghost" size="icon" aria-label="Full screen" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.current?.requestFullscreen().catch(() => undefined); }}><Maximize /></Button>
          <Versions projectId={id} flush={flush} />
          <SaveVersion projectId={id} flush={flush} />
          <ExportButton projectId={id} flush={flush} />
        </div>
      </header>
      <div className={cn('grid min-h-0', walking ? 'grid-cols-1' : 'grid-cols-1 grid-rows-[60vh_auto_auto] overflow-y-auto lg:grid-cols-[15.5rem_minmax(0,1fr)_19rem] lg:grid-rows-1 lg:overflow-hidden')}>
        {!walking && <aside aria-label="Scene list" className="order-2 h-72 min-h-0 border-b border-line lg:order-1 lg:h-auto lg:border-b-0 lg:border-r"><Hierarchy /></aside>}
        <div ref={stage} className="order-1 min-h-0 bg-panel lg:order-2"><Viewport /></div>
        {(!walking || assistant) && <aside aria-label={assistant ? 'Design' : 'Properties'} className={cn('order-3 min-h-0 overflow-y-auto border-line lg:border-l', walking && 'hidden')}>{assistant ? <Assistant projectId={id} flush={flush} /> : <Inspector />}</aside>}
      </div>
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 py-1.5 text-sm text-muted">
        <Button variant="ghost" size="icon" aria-label="Undo" disabled={!s.past.length || previewing} onClick={s.undo}><Undo2 /></Button>
        <Button variant="ghost" size="icon" aria-label="Redo" disabled={!s.future.length || previewing} onClick={s.redo}><Redo2 /></Button>
        {previewing && <span className="text-trace">Showing a proposal</span>}
        <span>Version {s.version}{s.dirty ? ', with changes since' : ''}</span>
        <span role="status" data-testid="sync-state">{problem ? '' : pending ? 'Sending' : 'All changes stored'}</span>
        {problem && (
          <span role="alert" className="text-bad">
            {problem.message}{' '}
            {stuck ? <button type="button" className="underline underline-offset-4" onClick={() => void reload()}>Reload the scene</button> : 'Trying again.'}
          </span>
        )}
        {s.message && <span role="alert" className="text-bad">{s.message}</span>}
      </footer>
    </div>
  );
}

function SaveVersion({ projectId, flush }: { projectId: string; flush: () => Promise<void> }) {
  const dirty = useScene((s) => s.dirty && !s.held), qc = useQueryClient();
  const [open, setOpen] = useState(false), [name, setName] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      await flush();
      return api.saveVersion(projectId, useScene.getState().revision, name.trim() || undefined);
    },
    onSuccess: (v) => {
      useScene.getState().saved(v.version);
      setOpen(false);
      setName('');
      void qc.invalidateQueries({ queryKey: qk.versions(projectId) });
    },
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); save.reset(); }}>
      <Button size="sm" variant="outline" disabled={!dirty} onClick={() => setOpen(true)}><Save />Save version</Button>
      <DialogContent title="Save this version" description="Versions are kept as they are. You can come back to any of them.">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <label className="grid gap-1.5 text-sm">Name, if you like
            <input autoFocus value={name} maxLength={80} placeholder="Warm living room" onChange={(e) => setName(e.target.value)} className="h-10 rounded-sm border border-line-strong bg-board px-3" />
          </label>
          {save.error && <p role="alert" className="text-sm text-bad">{save.error.message}</p>}
          <Button type="submit" disabled={save.isPending}>Save version</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Versions({ projectId, flush }: { projectId: string; flush: () => Promise<void> }) {
  const held = useScene((s) => s.held !== null), version = useScene((s) => s.version), dirty = useScene((s) => s.dirty);
  const list = useQuery({ queryKey: qk.versions(projectId), queryFn: () => api.versions(projectId) });
  const [asked, setAsked] = useState<number | null>(null);
  const restore = useMutation({
    mutationFn: async (v: number) => {
      await flush().catch(() => undefined);
      return api.restoreVersion(projectId, v, useScene.getState().revision);
    },
    onSuccess: (w) => { useScene.getState().load(projectId, w); setAsked(null); void list.refetch(); },
  });
  const go = (v: number) => (dirty ? setAsked(v) : restore.mutate(v));
  return (
    <>
      <select aria-label="Version" value={version} disabled={restore.isPending || held} onChange={(e) => { const v = Number(e.target.value); if (v !== version) go(v); }} className="h-8 max-w-48 rounded-sm border border-line-strong bg-board px-2 text-sm">
        {(list.data ?? []).map((v) => <option key={v.version} value={v.version}>{v.version}. {v.name}</option>)}
        {!list.data?.some((v) => v.version === version) && <option value={version}>{version}.</option>}
      </select>
      <Dialog open={asked !== null} onOpenChange={(o) => { if (!o) setAsked(null); }}>
        <DialogContent title="Discard your changes?" description={`You have changes since version ${version} that are not saved as a version. Opening version ${asked ?? ''} discards them.`}>
          {restore.error && <p role="alert" className="text-sm text-bad">{restore.error.message}</p>}
          <div className="flex justify-end gap-3">
            <DialogClose asChild><Button variant="ghost">Keep editing</Button></DialogClose>
            <Button variant="danger" disabled={restore.isPending} onClick={() => asked !== null && restore.mutate(asked)}>Discard and open</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Exports what is on screen. Unsaved changes become a version first, because files belong to versions. */
function ExportButton({ projectId, flush }: { projectId: string; flush: () => Promise<void> }) {
  const qc = useQueryClient(), jobs = useJobs(projectId), held = useScene((s) => s.held !== null);
  const [wanted, setWanted] = useState<number | null>(null);
  const start = useMutation<number, ApiFailure>({
    mutationFn: async () => {
      await flush();
      const s = useScene.getState();
      let v = s.version;
      if (s.dirty) {
        v = (await api.saveVersion(projectId, s.revision, 'Export')).version;
        useScene.getState().saved(v);
      }
      await api.requestExport(projectId, v);
      return v;
    },
    onSuccess: (v) => { setWanted(v); void qc.invalidateQueries({ queryKey: qk.project(projectId) }); },
  });
  const versions = useQuery({ queryKey: qk.versions(projectId), queryFn: () => api.versions(projectId) });
  const done = wanted !== null ? versions.data?.find((v) => v.version === wanted)?.model : undefined;
  const job = wanted !== null ? jobs.data?.find((j) => j.jobType === 'BUILD_MODEL' && j.sceneVersion === wanted) : undefined;
  const failed = start.error?.message ?? (job?.status === 'FAILED' ? job.error?.message : undefined);
  const busy = start.isPending || (wanted !== null && !done && !failed && (!job || !isTerminal(job.status)));
  return (
    <span className="flex items-center gap-2">
      {failed && <span role="alert" className="text-sm text-bad">{failed}</span>}
      {done && <Button asChild size="sm"><a href={exportUrl(projectId, done.id)} download onClick={() => setWanted(null)}><Download />Download GLB</a></Button>}
      {!done && <Button size="sm" disabled={busy || held} onClick={() => start.mutate()}><Download />{busy ? 'Preparing file' : 'Export'}</Button>}
    </span>
  );
}
