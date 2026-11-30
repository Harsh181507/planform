import type { ProjectDto } from '@planform/contracts';
import Link from 'next/link';
import { assetUrl } from '@/lib/api';
import { day, SOURCE, STATUS } from '@/lib/format';
import { Status } from './ui/bits';

export function ProjectCard({ project: p }: { project: ProjectDto }) {
  const s = STATUS[p.status];
  return (
    <Link href={`/projects/${p.id}`} className="group grid overflow-hidden rounded-md border border-line bg-panel transition-colors hover:border-line-strong">
      <div className="grid aspect-[16/10] place-items-center overflow-hidden bg-raised">
        {p.coverAssetId
          // Served by the API with the session cookie, which next/image would not forward.
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={assetUrl(p.id, p.coverAssetId, 'thumbnail')} alt="" loading="lazy" className="size-full object-cover" />
          : <span className="text-sm text-muted">No preview yet</span>}
      </div>
      <div className="grid gap-1 p-4">
        <h2 className="truncate text-lg group-hover:text-trace">{p.projectName}</h2>
        <p className="text-sm text-muted">{SOURCE[p.sourceType]}, {p.assetCount} {p.assetCount === 1 ? 'file' : 'files'}</p>
        <div className="mt-2 flex items-center justify-between gap-3">
          <Status tone={s.tone}>{s.label}</Status>
          <time dateTime={p.updatedAt} className="text-sm text-muted">{day(p.updatedAt)}</time>
        </div>
      </div>
    </Link>
  );
}
