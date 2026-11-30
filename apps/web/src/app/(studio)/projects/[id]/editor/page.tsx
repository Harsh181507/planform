'use client';
import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SignedIn } from '@/components/signed-in';
import { Problem } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { api, ApiFailure } from '@/lib/api';
import { qk, useProject, useProjectEvents } from '@/lib/hooks';

const Studio = dynamic(() => import('@/components/studio/studio'), { ssr: false, loading: () => <p className="p-8 text-muted">Loading the editor</p> });

export default function EditorPage() {
  return <SignedIn>{() => <Editor />}</SignedIn>;
}

function Editor() {
  const { id } = useParams<{ id: string }>();
  const project = useProject(id);
  useProjectEvents(id);
  // Once loaded, the editor owns the scene. A refetch would fight with edits that are still being sent.
  const scene = useQuery({ queryKey: qk.scene(id), queryFn: () => api.working(id), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false });
  if (project.error) return <main className="mx-auto max-w-lg p-8"><Problem error={project.error} onRetry={() => void project.refetch()} /></main>;
  if (scene.error instanceof ApiFailure && scene.error.status === 404) {
    return (
      <main className="mx-auto grid max-w-lg justify-items-start gap-4 p-8">
        <h1 className="text-2xl">Nothing to edit yet</h1>
        <p className="text-muted">Build a 3D model from your plan first.</p>
        <Button asChild><Link href={`/projects/${id}/plan`}>Go to the plan</Link></Button>
      </main>
    );
  }
  if (scene.error) return <main className="mx-auto max-w-lg p-8"><Problem error={scene.error} onRetry={() => void scene.refetch()} /></main>;
  if (!scene.data || !project.data) return <p className="p-8 text-muted">Opening the scene</p>;
  return <Studio project={project.data} initial={scene.data} />;
}
