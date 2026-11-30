import type { ProjectDto } from '@planform/contracts';
import Link from 'next/link';
import { cn } from '@/lib/cn';
import { PROJECT_TYPE, SOURCE, STATUS } from '@/lib/format';
import { Status } from './ui/bits';

export function ProjectHeader({ project: p, tab }: { project: ProjectDto; tab: 'files' | 'plan' | 'model' | 'settings' }) {
  const s = STATUS[p.status];
  const photos = p.sourceType === 'ROOM_PHOTOS';
  const plan = [['plan', photos ? 'Room' : 'Plan', `/projects/${p.id}/plan`], ['model', 'Model', `/projects/${p.id}/model`]] as const;
  const tabs = [
    ['files', 'Files', `/projects/${p.id}`], ...plan, ['settings', 'Settings', `/projects/${p.id}/settings`],
  ] as const;
  return (
    <div className="grid gap-5 border-b border-line">
      <div className="grid gap-2">
        <h1 className="text-3xl [overflow-wrap:anywhere]">{p.projectName}</h1>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
          <span>{PROJECT_TYPE[p.projectType]} from {SOURCE[p.sourceType].toLowerCase()}</span>
          <span data-testid="project-status"><Status tone={s.tone}>{s.label}</Status></span>
        </div>
      </div>
      <nav aria-label="Project" className="flex gap-6">
        {tabs.map(([key, label, href]) => (
          <Link key={key} href={href} aria-current={tab === key ? 'page' : undefined}
            className={cn('-mb-px border-b-2 border-transparent pb-3 text-muted hover:text-text', tab === key && 'border-trace text-text')}>{label}</Link>
        ))}
      </nav>
    </div>
  );
}
