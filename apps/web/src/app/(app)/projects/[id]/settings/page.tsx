'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProjectDto } from '@planform/contracts';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ProjectHeader } from '@/components/project-header';
import { TypePicker } from '@/components/type-picker';
import { Problem, Status } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Field, FormError } from '@/components/ui/field';
import { api } from '@/lib/api';
import { qk, useProject } from '@/lib/hooks';

export default function ProjectSettings() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id);
  if (project.error) return <Problem error={project.error} onRetry={() => void project.refetch()} />;
  if (!project.data) return <p className="text-muted">Loading project</p>;
  return (
    <div className="grid gap-8">
      <ProjectHeader project={project.data} tab="settings" />
      <div className="grid max-w-2xl gap-12">
        <Details key={project.data.id} project={project.data} />
        <Engines />
        <DeleteProject project={project.data} />
      </div>
    </div>
  );
}

function Details({ project }: { project: ProjectDto }) {
  const qc = useQueryClient();
  const [name, setName] = useState(project.projectName), [type, setType] = useState(project.projectType);
  const save = useMutation({
    mutationFn: () => api.updateProject(project.id, { projectName: name, projectType: type }),
    onSuccess: (p) => { qc.setQueryData(qk.project(p.id), p); setName(p.projectName); },
  });
  const dirty = name !== project.projectName || type !== project.projectType;
  return (
    <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h2 className="text-xl">Details</h2>
      <FormError>{save.error?.message}</FormError>
      <Field label="Project name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} error={name.trim() ? undefined : 'Name the project'} />
      <TypePicker value={type} onChange={setType} />
      <div className="flex items-center gap-4">
        <Button type="submit" variant="outline" disabled={!dirty || !name.trim() || save.isPending}>Save changes</Button>
        <span role="status" className="text-sm text-good">{save.isSuccess && !dirty ? 'Saved' : ''}</span>
      </div>
    </form>
  );
}

function Engines() {
  const caps = useQuery({ queryKey: ['capabilities'], queryFn: api.capabilities });
  const c = caps.data;
  return (
    <section className="grid gap-4">
      <h2 className="text-xl">Processing on this server</h2>
      {caps.error ? <Problem error={caps.error} onRetry={() => void caps.refetch()} /> : !c ? <p className="text-muted">Checking</p> : (
        <>
          <Status tone={c.workersOnline ? 'good' : 'bad'}>
            {c.workersOnline ? `${c.workersOnline} ${c.workersOnline === 1 ? 'worker' : 'workers'} online` : 'No worker online. Uploads will wait in the queue.'}
          </Status>
          {c.reachable ? (
            <table className="w-full text-sm">
              <caption className="pb-2 text-left text-muted">Reported by the reconstruction service, running on {c.device === 'cuda' ? 'GPU' : 'CPU'}.</caption>
              <tbody>
                {c.engines.map((e) => (
                  <tr key={e.name} className="border-t border-line align-top">
                    <th scope="row" className="py-2 pr-4 text-left font-medium">{e.name}</th>
                    <td className="py-2 pr-4 text-muted">{e.purpose}</td>
                    <td className="py-2 text-right"><Status tone={e.available ? 'good' : 'muted'}>{e.detail}</Status></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-muted">The reconstruction service is not answering, so its engines are unknown.</p>}
        </>
      )}
    </section>
  );
}

function DeleteProject({ project }: { project: ProjectDto }) {
  const router = useRouter(), qc = useQueryClient();
  const [typed, setTyped] = useState('');
  const remove = useMutation({
    mutationFn: () => api.deleteProject(project.id),
    onSuccess: () => {
      router.replace('/dashboard');
      qc.removeQueries({ queryKey: qk.projects });
    },
  });
  return (
    <section className="grid justify-items-start gap-4 border-t border-line pt-8">
      <h2 className="text-xl">Delete project</h2>
      <p className="text-muted">Removes the project, its files and its previews.</p>
      <Dialog onOpenChange={() => setTyped('')}>
        <DialogTrigger asChild><Button variant="danger">Delete project</Button></DialogTrigger>
        <DialogContent title="Delete this project?" description={`Type “${project.projectName}” to confirm. This cannot be undone.`}>
          <FormError>{remove.error?.message}</FormError>
          <Field label="Project name" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
          <Button variant="danger" disabled={typed !== project.projectName || remove.isPending} onClick={() => remove.mutate()}>Delete project</Button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
