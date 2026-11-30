'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isTerminal, type AssetDto, type JobDto } from '@planform/contracts';
import { Download, RotateCw, Square, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { api, assetUrl } from '@/lib/api';
import { fileKind, fileSize, inspectionFacts } from '@/lib/format';
import { qk } from '@/lib/hooks';
import { Progress, Status } from './ui/bits';
import { Button } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from './ui/dialog';

export function AssetRow({ asset: a, job }: { asset: AssetDto; job: JobDto | undefined }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const settle = () => qc.invalidateQueries({ queryKey: qk.project(a.projectId) });
  const cancel = useMutation({ mutationFn: () => api.cancelJob(job!.id), onSettled: settle });
  const retry = useMutation({ mutationFn: () => api.retryJob(job!.id), onSettled: settle });
  const remove = useMutation({ mutationFn: () => api.deleteAsset(a.projectId, a.id), onSuccess: () => { setConfirm(false); return settle(); } });

  const active = !!job && !isTerminal(job.status);
  const retryable = job?.status === 'CANCELLED' || (job?.status === 'FAILED' && job.error?.retryable);
  const error = cancel.error ?? retry.error ?? (confirm ? null : remove.error);
  return (
    <li className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-4 gap-y-3 border-t border-line py-4 sm:grid-cols-[6rem_minmax(0,1fr)_auto]" data-testid="asset-row">
      {a.hasPreview ? (
        <Dialog>
          <DialogTrigger className="aspect-[4/3] overflow-hidden rounded-sm bg-raised" aria-label={`Preview ${a.originalName}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={assetUrl(a.projectId, a.id, 'thumbnail')} alt="" className="size-full object-cover" />
          </DialogTrigger>
          <DialogContent title={a.originalName} className="max-w-5xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={assetUrl(a.projectId, a.id, 'preview')} alt={`Preview of ${a.originalName}`} className="mx-auto max-h-[72dvh] w-auto max-w-full rounded-sm" />
          </DialogContent>
        </Dialog>
      ) : <div className="aspect-[4/3] rounded-sm bg-raised" />}

      <div className="grid content-start gap-1.5">
        <p className="truncate font-medium" title={a.originalName}>{a.originalName}</p>
        <p className="text-sm text-muted tabular-nums">{[fileKind(a.mimeType), fileSize(a.fileSize), ...inspectionFacts(a)].join(', ')}</p>
        {active ? (
          <div className="grid max-w-sm gap-1.5">
            <Progress value={job.progress} label={`Checking ${a.originalName}`} />
            <p className="text-sm text-muted">{job.currentStage}</p>
          </div>
        ) : a.status === 'READY' ? <Status tone="good">Checked</Status>
          : a.status === 'REJECTED' ? <Status tone="bad" className="text-bad">{a.rejectionReason}</Status>
            : <Status tone="bad" className="text-bad">{job?.status === 'CANCELLED' ? 'Check stopped' : job?.error?.message ?? 'Not checked'}</Status>}
        {a.inspection?.warnings.map((w) => (
          <p key={w.code} className="flex items-start gap-2 text-sm text-trace"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{w.message}</p>
        ))}
        {error && <p role="alert" className="text-sm text-bad">{error.message}</p>}
      </div>

      <div className="col-start-2 flex items-start gap-1 sm:col-start-3">
        {active && <Button variant="ghost" size="icon" aria-label="Stop checking" title="Stop checking" disabled={cancel.isPending} onClick={() => cancel.mutate()}><Square /></Button>}
        {retryable && <Button variant="ghost" size="icon" aria-label="Check again" title="Check again" disabled={retry.isPending} onClick={() => retry.mutate()}><RotateCw /></Button>}
        <Button asChild variant="ghost" size="icon"><a href={assetUrl(a.projectId, a.id, 'original')} download aria-label="Download original" title="Download original"><Download /></a></Button>
        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogTrigger asChild><Button variant="ghost" size="icon" aria-label="Delete file" title="Delete file"><Trash2 /></Button></DialogTrigger>
          <DialogContent title="Delete this file?" description={`“${a.originalName}” and its preview will be removed. This cannot be undone.`}>
            {remove.error && <p role="alert" className="text-sm text-bad">{remove.error.message}</p>}
            <div className="flex justify-end gap-3">
              <DialogClose asChild><Button variant="ghost">Keep file</Button></DialogClose>
              <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>Delete file</Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </li>
  );
}
