'use client';
import type { DesignProposalDto } from '@planform/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { qk } from '@/lib/hooks';
import { useScene } from '@/lib/scene-store';
import { Button } from '../ui/button';

const EXAMPLES = [
  'Make it luxurious with beige walls, marble flooring, warm lighting and a modern L-shaped sofa', 'Use a Scandinavian design. Keep the floor.',
  'Furnish as a bedroom', 'Use warm wooden wall panels', 'Add a false ceiling with indirect lighting', 'Change the floor to white Italian marble',
];

function Notes({ title, items, alert }: { title: string; items: string[]; alert?: boolean }) {
  if (!items.length) return null;
  return (
    <div className={cn('grid gap-1 border-l-2 pl-3', alert ? 'border-bad' : 'border-line-strong')}>
      <p className={cn('text-sm', alert ? 'text-bad' : 'text-muted')}>{title}</p>
      <ul className="grid gap-1 text-sm">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}

/** Ask, look, decide. Nothing is stored until a proposal is applied. */
export function Assistant({ projectId, flush }: { projectId: string; flush: () => Promise<void> }) {
  const rooms = useScene((s) => s.scene!.rooms), selected = useScene((s) => s.selected), previewing = useScene((s) => s.held !== null);
  const qc = useQueryClient();
  const [prompt, setPrompt] = useState(''), [room, setRoom] = useState(selected?.kind === 'room' ? selected.id : '');
  const [proposal, setProposal] = useState<DesignProposalDto | null>(null), [variant, setVariant] = useState(0), [done, setDone] = useState<number | null>(null);
  const history = useQuery({ queryKey: qk.designs(projectId), queryFn: () => api.designs(projectId) });

  const stop = () => {
    useScene.getState().endPreview();
    setProposal(null);
  };
  useEffect(() => () => useScene.getState().endPreview(), []);

  const preview = useMutation({
    mutationFn: ({ id, n }: { id: string; n: number }) => api.designPreview(projectId, id, n),
    onSuccess: (p, { n }) => { setVariant(n); useScene.getState().preview(p.scene); },
  });
  const ask = useMutation({
    mutationFn: async () => {
      useScene.getState().endPreview();
      setProposal(null);
      setDone(null);
      await flush();
      return api.design(projectId, useScene.getState().revision, prompt.trim(), room || null);
    },
    onSuccess: (p) => {
      setProposal(p);
      if (p.variants.length) preview.mutate({ id: p.id, n: 0 });
    },
  });
  const apply = useMutation({
    mutationFn: () => api.designApply(projectId, proposal!.id, variant, proposal!.revision),
    onSuccess: (r) => {
      useScene.getState().adopt(r);
      setProposal(null);
      setPrompt('');
      setDone(r.version);
      void qc.invalidateQueries({ queryKey: qk.versions(projectId) });
      void qc.invalidateQueries({ queryKey: qk.designs(projectId) });
    },
  });
  const error = ask.error ?? preview.error ?? apply.error, busy = ask.isPending || apply.isPending;
  const shown = proposal?.variants[variant];

  return (
    <div className="grid content-start">
      <form className="grid gap-3 border-b border-line p-4" onSubmit={(e) => { e.preventDefault(); if (prompt.trim()) ask.mutate(); }}>
        <h2 className="text-base">Design assistant</h2>
        <label className="grid gap-1.5 text-sm">Where
          <select value={room} onChange={(e) => setRoom(e.target.value)} className="h-9 rounded-sm border border-line-strong bg-board px-2">
            <option value="">The whole home</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm">What would you like to change?
          <textarea value={prompt} rows={4} maxLength={600} onChange={(e) => setPrompt(e.target.value)} placeholder={EXAMPLES[0]}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }}
            className="resize-y rounded-sm border border-line-strong bg-board px-3 py-2" />
        </label>
        <Button type="submit" disabled={busy || prompt.trim().length < 3}>{ask.isPending ? 'Working it out' : 'Propose a design'}</Button>
        {!proposal && !prompt && (
          <div className="grid gap-1.5">
            <p className="text-sm text-muted">For example</p>
            {EXAMPLES.map((x) => <button key={x} type="button" onClick={() => setPrompt(x)} className="text-left text-sm text-pencil underline-offset-4 hover:underline">{x}</button>)}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-bad">{error.message}</p>}
        {done !== null && <p role="status" className="text-sm text-good">Applied, and saved as version {done}. Undo takes it back.</p>}
      </form>

      {proposal && (
        <section aria-label="Proposal" className="grid gap-4 border-b border-line p-4">
          <Notes title="Not done" items={proposal.refused} alert />
          <Notes title="Not used from your request" items={proposal.unclear} />
          {!proposal.variants.length && <p className="text-sm">There is nothing here I can change. Try naming a surface, a piece of furniture, a style or the light.</p>}
          {proposal.variants.length > 1 && (
            <div role="radiogroup" aria-label="Variations" className="grid gap-1.5">
              {proposal.variants.map((v, i) => (
                <button key={i} type="button" role="radio" aria-checked={variant === i} disabled={preview.isPending || busy} onClick={() => preview.mutate({ id: proposal.id, n: i })}
                  className={cn('flex items-center justify-between gap-3 rounded-sm border border-line px-3 py-2 text-left text-sm hover:bg-raised', variant === i && 'border-trace text-trace')}>
                  <span>{v.label}</span><span className="text-muted">{v.operations} edits</span>
                </button>
              ))}
            </div>
          )}
          {shown && <>
            <Notes title="This would change" items={shown.changes} />
            <Notes title="Left out" items={shown.skipped} />
            <p className="text-sm text-muted">Walls, doors and windows stay exactly where they are. {proposal.engine === 'model' ? 'Your request was read by the language model on this server.' : 'Your request was read by built-in rules, without a language model.'}</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!previewing || busy || preview.isPending} onClick={() => apply.mutate()}>{apply.isPending ? 'Applying' : 'Apply this design'}</Button>
              <Button variant="ghost" disabled={busy} onClick={stop}>Discard</Button>
            </div>
          </>}
          {!shown && <Button variant="ghost" className="justify-self-start" onClick={stop}>Close</Button>}
        </section>
      )}

      {!!history.data?.length && (
        <section aria-label="Earlier designs" className="grid gap-3 p-4">
          <h2 className="text-base">Earlier designs</h2>
          <ol className="grid gap-3 text-sm">
            {history.data.map((d) => (
              <li key={d.id}><p>{d.prompt}</p><p className="text-muted">Version {d.version}{d.label !== 'Proposal' && `, ${d.label}`}. {d.changes.length} {d.changes.length === 1 ? 'change' : 'changes'}</p></li>
            ))}
          </ol>
          <p className="text-sm text-muted">To go back to one, choose its version at the top.</p>
        </section>
      )}
    </div>
  );
}
