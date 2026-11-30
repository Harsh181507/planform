'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isTerminal, type SceneVersionDto } from '@planform/contracts';
import { Download, PencilRuler } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { ProjectHeader } from '@/components/project-header';
import { Problem, Progress } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api, exportUrl } from '@/lib/api';
import { fileSize } from '@/lib/format';
import { qk, useJobs, useProject, useProjectEvents } from '@/lib/hooks';

const ModelViewer = dynamic(() => import('@/components/model/viewer'), { ssr: false, loading: () => <p className="p-6 text-muted">Loading the viewer</p> });

export default function ModelPage() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id), jobs = useJobs(id), qc = useQueryClient();
  useProjectEvents(id);
  const versions = useQuery({ queryKey: qk.versions(id), queryFn: () => api.versions(id) });
  const [picked, setPicked] = useState<number | null>(null);
  const retry = useMutation({ mutationFn: (v: number) => api.requestExport(id, v), onSettled: () => qc.invalidateQueries({ queryKey: qk.project(id) }) });

  if (project.error) return <Problem error={project.error} onRetry={() => void project.refetch()} />;
  if (!project.data) return <p className="text-muted">Loading project</p>;
  const list = versions.data ?? [];
  const current = list.find((v) => v.version === picked) ?? list.find((v) => v.active) ?? list[0];
  const job = current && jobs.data?.find((j) => j.jobType === 'BUILD_MODEL' && j.sceneVersion === current.version);
  return (
    <div className="grid gap-6">
      <ProjectHeader project={project.data} tab="model" />
      {versions.error ? <Problem error={versions.error} onRetry={() => void versions.refetch()} /> : versions.isPending ? <p className="text-muted">Loading models</p>
        : !current ? (
          <div className="grid justify-items-start gap-3 rounded-md border border-dashed border-line-strong p-10">
            <h2 className="text-xl">No model yet</h2>
            <p className="text-muted">Read a floor plan, check it, set its scale and build.</p>
            <Button asChild><Link href={`/projects/${id}/plan`}>Go to the plan</Link></Button>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
            <div className="h-[calc(100dvh-15.5rem)] min-h-[28rem] overflow-hidden rounded-md border border-line bg-panel">
              {current.model ? <ModelViewer key={current.model.id} url={exportUrl(id, current.model.id)} bounds={current.model.stats.bounds} />
                : job && !isTerminal(job.status) ? (
                  <div className="mx-auto grid h-full max-w-sm content-center gap-3 p-6"><h2 className="text-xl">Building the model</h2><Progress value={job.progress} label="Building the model" /><p className="text-muted">{job.currentStage}</p></div>
                ) : (
                  <div className="grid h-full content-center justify-items-center gap-3 p-6">
                    <p role="alert" className="text-bad">{job?.error?.message ?? 'This version has no 3D file.'}</p>
                    <Button variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(current.version)}>Build again</Button>
                  </div>
                )}
            </div>
            <aside className="grid content-start gap-8">
              <Button asChild className="justify-self-start"><Link href={`/projects/${id}/editor`}><PencilRuler />Edit and walk through</Link></Button>
              <Facts v={current} projectId={id} />
              <section className="grid gap-3">
                <h2 className="text-base">Versions</h2>
                <ul className="grid gap-1">
                  {list.map((v) => (
                    <li key={v.version}>
                      <button type="button" aria-pressed={v.version === current.version} onClick={() => setPicked(v.version)}
                        className="flex w-full items-center justify-between gap-3 rounded-sm px-3 py-2 text-left text-sm text-muted hover:bg-raised aria-pressed:bg-raised aria-pressed:text-text">
                        <span className="min-w-0 truncate">{v.version}. {v.name}{v.active ? ', in use' : ''}</span>
                        <time dateTime={v.createdAt}>{new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(v.createdAt))}</time>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </aside>
          </div>
        )}
    </div>
  );
}

function Facts({ v, projectId }: { v: SceneVersionDto; projectId: string }) {
  const b = v.model?.stats.bounds;
  const scene = useQuery({ queryKey: [...qk.versions(projectId), v.version, 'scene'], queryFn: () => api.scene(projectId, v.version), staleTime: Infinity });
  const s = scene.data?.scene;
  const assumed = s ? [...new Set([
    ...(s.walls.some((w) => w.height.source === 'default') ? ['Wall height'] : []),
    ...(s.openings.some((o) => o.kind !== 'window' && o.height.source === 'default') ? ['Door height'] : []),
    ...(s.openings.some((o) => o.kind === 'window' && o.height.source === 'default') ? ['Window height and sill'] : []),
    'Floor and ceiling thickness',
  ])] : [];
  const unchecked = s ? [...s.walls, ...s.openings].filter((e) => !e.provenance.confirmed).length : 0;
  return (
    <section className="grid gap-3 text-sm">
      <h2 className="text-base">Version {v.version}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-muted [&_dd]:text-right [&_dd]:tabular-nums [&_dd]:text-text">
        {b && <><dt>Size</dt><dd data-testid="model-size">{b.width.toFixed(2)} × {b.depth.toFixed(2)} m</dd><dt>Overall height</dt><dd>{b.height.toFixed(2)} m</dd></>}
        <dt>Rooms</dt><dd>{v.rooms}</dd><dt>Walls</dt><dd>{v.walls}</dd><dt>Openings</dt><dd>{v.openings}</dd><dt>Furniture</dt><dd>{v.objects}</dd>
        {v.model && <><dt>Triangles</dt><dd>{v.model.stats.triangles.toLocaleString()}</dd></>}
      </dl>
      {s?.metadata.scaleStatus === 'approximate' && <p className="text-trace">Approximate. This room was read from photos{s.calibration.length ? ', one of them only' : ' and nothing in it has been measured'}.</p>}
      {s && <p className="text-muted">{s.metadata.sourceType === 'ROOM_PHOTOS' ? 'Lengths are estimated from photos.' : 'Lengths come from your scale.'} Estimated: {assumed.join(', ').toLowerCase()}.{unchecked > 0 && ` ${unchecked} detected elements were not changed or confirmed by hand.`}</p>}
      {v.model && (
        <Button asChild variant="outline" className="justify-self-start"><a href={exportUrl(projectId, v.model.id)} download><Download />Download GLB, {fileSize(v.model.fileSize)}</a></Button>
      )}
    </section>
  );
}
