'use client';
import type { JobDto } from '@planform/contracts';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AssetRow } from '@/components/asset-row';
import { DropZone } from '@/components/drop-zone';
import { ProjectHeader } from '@/components/project-header';
import { Problem, Progress, Status } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { useUploads } from '@/components/use-uploads';
import { fileSize } from '@/lib/format';
import { useAssets, useJobs, useProject, useProjectEvents } from '@/lib/hooks';

export default function ProjectFiles() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id), assets = useAssets(id), jobs = useJobs(id);
  const live = useProjectEvents(id);
  const { uploads, add, dismiss } = useUploads(id);

  if (project.error) return <Problem error={project.error} onRetry={() => void project.refetch()} />;
  if (!project.data) return <p className="text-muted">Loading project</p>;
  const latest = new Map<string, JobDto>();
  for (const j of jobs.data ?? []) {
    if (j.jobType !== 'INGEST_ASSET' || !j.assetId) continue;
    const seen = latest.get(j.assetId);
    if (!seen || j.createdAt > seen.createdAt) latest.set(j.assetId, j);
  }
  const list = assets.data ?? [];
  return (
    <div className="grid gap-8">
      <ProjectHeader project={project.data} tab="files" />
      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="grid content-start gap-8">
          <DropZone source={project.data.sourceType} onFiles={add} />
          {assets.error && <Problem error={assets.error} onRetry={() => void assets.refetch()} />}
          {(list.length > 0 || uploads.length > 0) && (
            <section aria-label="Files">
              <div className="flex items-center justify-between gap-4 pb-3">
                <h2 className="text-xl">Files</h2>
                {!live && <Status tone="muted">Reconnecting to live updates</Status>}
              </div>
              <ul>
                {list.map((a) => <AssetRow key={a.id} asset={a} job={latest.get(a.id)} />)}
                {uploads.map((u) => (
                  <li key={u.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-t border-line py-4">
                    <div className="grid gap-1.5">
                      <p className="truncate font-medium">{u.file.name}</p>
                      {u.error ? <p role="alert" className="text-sm text-bad">{u.error}</p> : (
                        <div className="grid max-w-sm gap-1.5">
                          <Progress value={u.progress * 100} label={`Uploading ${u.file.name}`} />
                          <p className="text-sm text-muted tabular-nums">Uploading {fileSize(u.file.size)}</p>
                        </div>
                      )}
                    </div>
                    <Button variant="ghost" size="icon" aria-label={u.error ? 'Dismiss' : 'Stop upload'} onClick={() => dismiss(u.key)}><X /></Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <aside className="grid content-start gap-3 text-sm text-muted">
          <h2 className="text-base text-text">About the file check</h2>
          <p>Each file is opened in isolation, measured and given a preview. Warnings are advice and never block you.</p>
          <p>Sizes shown are pixels, or the units written in a DXF. Real dimensions will come from a measurement you confirm.</p>
          {list.some((a) => a.status === 'READY') && (
            <Button asChild className="mt-2 justify-self-start"><Link href={`/projects/${id}/plan`}>{project.data.sourceType === 'FLOOR_PLAN' ? 'Read the plan' : 'Read the photos'}</Link></Button>
          )}
        </aside>
      </div>
    </div>
  );
}
