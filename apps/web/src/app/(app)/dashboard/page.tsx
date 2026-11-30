'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ProjectCard } from '@/components/project-card';
import { Problem } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { qk } from '@/lib/hooks';

export default function Dashboard() {
  const [text, setText] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250);
    return () => clearTimeout(t);
  }, [text]);
  const list = useQuery({
    queryKey: [...qk.projects, page, q], queryFn: ({ signal }) => api.projects({ page, q }, signal), placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const empty = list.data?.total === 0;
  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl">Projects</h1>
        <div className="flex flex-wrap items-center gap-3">
          {(q || text || !empty) && (
            <input type="search" aria-label="Search projects" placeholder="Search by name" value={text} maxLength={120}
              onChange={(e) => setText(e.target.value)} className="h-10 w-56 rounded-sm border border-line-strong bg-board px-3 placeholder:text-muted/60" />
          )}
          <Button asChild><Link href="/projects/new"><Plus />New project</Link></Button>
        </div>
      </div>
      {list.error ? <Problem error={list.error} onRetry={() => void list.refetch()} /> : !list.data ? <p className="text-muted">Loading projects</p>
        : empty ? (
          <div className="grid justify-items-start gap-4 rounded-md border border-dashed border-line-strong p-10">
            <h2 className="text-xl">{q ? `No project matches “${q}”` : 'Start with a drawing or some photos'}</h2>
            {!q && <p className="max-w-[56ch] text-muted">A project holds the files for one space. Create it, add a floor plan or room photos, and Planform checks each file.</p>}
          </div>
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {list.data.items.map((p) => <li key={p.id}><ProjectCard project={p} /></li>)}
          </ul>
        )}
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-4 text-sm text-muted">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="tabular-nums">Page {page} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      )}
    </div>
  );
}
