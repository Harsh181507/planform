'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isTerminal, MAX_PHOTOS, MIN_PHOTOS, type JobDto } from '@planform/contracts';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PlanEditor } from '@/components/plan/editor';
import { ProjectHeader } from '@/components/project-header';
import { Problem, Progress } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api, ApiFailure, assetUrl } from '@/lib/api';
import { qk, useAssets, useJobs, useProject, useProjectEvents } from '@/lib/hooks';

export default function PlanPage() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id), jobs = useJobs(id);
  useProjectEvents(id);
  const qc = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const job = jobs.data?.find((j) => j.jobType === 'VECTORIZE_PLAN' || j.jobType === 'RECONSTRUCT_PHOTOS');
  const running = !!job && !isTerminal(job.status);
  const plan = useQuery({
    queryKey: qk.plan(id),
    queryFn: () => api.plan(id).catch((e) => {
      if (e instanceof ApiFailure && e.status === 404) return null;
      throw e;
    }),
    // The editor owns the plan while it is open. Only a new reading may replace it.
    staleTime: Infinity,
  });
  const seen = useRef<string | null>(null);
  const finished = job?.status === 'COMPLETED' ? `${job.id}:${job.completedAt}` : null;
  useEffect(() => {
    if (!jobs.data) return;
    if (seen.current !== null && finished && finished !== seen.current) {
      setChoosing(false);
      void qc.invalidateQueries({ queryKey: qk.plan(id) });
    }
    seen.current = finished ?? '';
  }, [finished, jobs.data, id, qc]);

  if (project.error) return <Problem error={project.error} onRetry={() => void project.refetch()} />;
  if (!project.data) return <p className="text-muted">Loading project</p>;
  return (
    <div className="grid gap-6">
      <ProjectHeader project={project.data} tab="plan" />
      {running ? <Reading job={job} /> : plan.error ? <Problem error={plan.error} onRetry={() => void plan.refetch()} />
        : plan.isPending ? <p className="text-muted">Loading plan</p>
          : plan.data && !choosing ? <PlanEditor plan={plan.data} onReadAgain={() => setChoosing(true)} />
            : project.data.sourceType === 'ROOM_PHOTOS' ? <ChoosePhotos projectId={id} failed={job?.status === 'FAILED' ? job : undefined} onCancel={plan.data ? () => setChoosing(false) : undefined} />
            : <Choose projectId={id} failed={job?.status === 'FAILED' ? job : undefined} onCancel={plan.data ? () => setChoosing(false) : undefined} />}
    </div>
  );
}

function Reading({ job }: { job: JobDto }) {
  const cancel = useMutation({ mutationFn: () => api.cancelJob(job.id) });
  return (
    <div className="grid max-w-lg gap-3 rounded-md border border-line bg-panel p-6">
      <h2 className="text-xl">{job.jobType === 'RECONSTRUCT_PHOTOS' ? 'Reading the photos' : 'Reading the plan'}</h2>
      <Progress value={job.progress} label="Reading" />
      <p className="text-muted">{job.currentStage}</p>
      {job.jobType === 'RECONSTRUCT_PHOTOS' && <p className="text-sm text-muted">On a server without a graphics card, one photo takes under a minute and a set of photos several minutes. You can leave this page.</p>}
      <Button variant="ghost" size="sm" className="justify-self-start" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Stop</Button>
    </div>
  );
}

function ChoosePhotos({ projectId, failed, onCancel }: { projectId: string; failed: JobDto | undefined; onCancel: (() => void) | undefined }) {
  const assets = useAssets(projectId), qc = useQueryClient();
  const ready = assets.data?.filter((a) => a.status === 'READY') ?? [];
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = (picked ?? ready.map((a) => a.id)).filter((id) => ready.some((a) => a.id === id)).slice(0, MAX_PHOTOS);
  const start = useMutation({
    mutationFn: () => api.reconstruct(projectId, ready.map((a) => a.id).filter((id) => chosen.includes(id))),
    onSuccess: (job) => qc.setQueryData<JobDto[]>(qk.jobs(projectId), (l) => [job, ...(l ?? []).filter((j) => j.id !== job.id)]),
  });
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const ok = chosen.length === 1 || chosen.length >= MIN_PHOTOS;
  return (
    <div className="grid gap-5">
      <div className="grid gap-1">
        <h2 className="text-xl">Choose photos of one room</h2>
        <p className="max-w-[68ch] text-muted">One photo gives a quick, approximate room. {MIN_PHOTOS} or more that overlap give a much better shape. Walk around the room with the camera upright, keep the same zoom, and have every wall in at least two photos. Either way, one distance you measure makes the sizes real.</p>
      </div>
      {(failed?.error || start.error) && <p role="alert" className="max-w-[68ch] text-bad">{start.error?.message ?? failed?.error?.message}</p>}
      {assets.isPending ? <p className="text-muted">Loading photos</p> : ready.length === 0 ? (
        <p className="text-muted">No checked photo yet. <Link href={`/projects/${projectId}`} className="text-pencil underline underline-offset-4">Upload photos</Link></p>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {ready.map((a) => (
              <li key={a.id}>
                <label className="grid cursor-pointer gap-2 rounded-md border border-line-strong p-2 has-checked:border-trace has-checked:bg-panel has-focus-visible:outline-2 has-focus-visible:outline-pencil">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={assetUrl(projectId, a.id, 'thumbnail')} alt="" className="aspect-[4/3] w-full rounded-sm bg-raised object-cover" />
                  <span className="flex items-center gap-2 text-sm"><input type="checkbox" checked={chosen.includes(a.id)} onChange={() => toggle(a.id)} className="size-4 shrink-0 accent-trace" /><span className="truncate">{a.originalName}</span></span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-4">
            <Button disabled={!ok || start.isPending} onClick={() => start.mutate()}>{chosen.length === 1 ? 'Read one photo' : `Read ${chosen.length} photos`}</Button>
            {!ok && <p className="text-sm text-muted">Choose one photo, or at least {MIN_PHOTOS}.</p>}
          </div>
        </>
      )}
      {onCancel && <Button variant="ghost" className="justify-self-start" onClick={onCancel}>Back to the room</Button>}
    </div>
  );
}

function Choose({ projectId, failed, onCancel }: { projectId: string; failed: JobDto | undefined; onCancel: (() => void) | undefined }) {
  const assets = useAssets(projectId), qc = useQueryClient();
  const start = useMutation({
    mutationFn: (assetId: string) => api.reconstruct(projectId, [assetId]),
    onSuccess: (job) => qc.setQueryData<JobDto[]>(qk.jobs(projectId), (l) => [job, ...(l ?? []).filter((j) => j.id !== job.id)]),
  });
  const ready = assets.data?.filter((a) => a.status === 'READY') ?? [];
  return (
    <div className="grid gap-5">
      <div className="grid gap-1">
        <h2 className="text-xl">Choose the drawing to read</h2>
        <p className="max-w-[64ch] text-muted">Walls, doors and windows are found on one floor plan. You check and correct the result before anything is built.</p>
      </div>
      {(failed?.error || start.error) && <p role="alert" className="text-bad">{start.error?.message ?? failed?.error?.message}</p>}
      {assets.isPending ? <p className="text-muted">Loading files</p> : ready.length === 0 ? (
        <p className="text-muted">No checked drawing yet. <Link href={`/projects/${projectId}`} className="text-pencil underline underline-offset-4">Upload a floor plan</Link></p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ready.map((a) => (
            <li key={a.id} className="grid gap-3 rounded-md border border-line bg-panel p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={assetUrl(projectId, a.id, 'thumbnail')} alt="" className="aspect-[16/10] w-full rounded-sm bg-raised object-contain" />
              <p className="truncate" title={a.originalName}>{a.originalName}</p>
              <Button size="sm" disabled={start.isPending} onClick={() => start.mutate(a.id)} aria-label={`Read ${a.originalName}`}>Read this plan</Button>
            </li>
          ))}
        </ul>
      )}
      {onCancel && <Button variant="ghost" className="justify-self-start" onClick={onCancel}>Back to the plan</Button>}
    </div>
  );
}
