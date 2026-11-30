'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isTerminal, type AssetDto, type JobDto, type ProjectEvent } from '@planform/contracts';
import { useEffect, useState } from 'react';
import { api } from './api';

export const qk = {
  me: ['me'] as const,
  projects: ['projects'] as const,
  project: (id: string) => ['project', id] as const,
  assets: (id: string) => ['project', id, 'assets'] as const,
  jobs: (id: string) => ['project', id, 'jobs'] as const,
  designs: (id: string) => ['project', id, 'designs'] as const,
  versions: (id: string) => ['project', id, 'versions'] as const,
  /** Outside the project prefix: a live update must not refetch a plan that is being edited. */
  plan: (id: string) => ['plan', id] as const,
  scene: (id: string) => ['scene', id] as const,
};

export const useMe = () => useQuery({ queryKey: qk.me, queryFn: api.me, retry: false, staleTime: 60_000 });
export const useProject = (id: string) => useQuery({ queryKey: qk.project(id), queryFn: () => api.project(id) });
export const useAssets = (id: string) => useQuery({ queryKey: qk.assets(id), queryFn: () => api.assets(id) });
export const useJobs = (id: string) => useQuery({ queryKey: qk.jobs(id), queryFn: () => api.jobs(id) });

function put<T extends { id: string }>(list: T[] | undefined, item: T, position: 'start' | 'end'): T[] {
  if (!list) return [item];
  if (list.some((x) => x.id === item.id)) return list.map((x) => (x.id === item.id ? item : x));
  return position === 'start' ? [item, ...list] : [...list, item];
}

/** Keeps a project's files and jobs current. Returns whether the live connection is up. */
export function useProjectEvents(id: string): boolean {
  const qc = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => {
    let source: EventSource | null = null, timer: ReturnType<typeof setTimeout> | undefined, delay = 1000, closed = false;
    const refetch = () => void qc.invalidateQueries({ queryKey: qk.project(id) });
    const connect = () => {
      source = new EventSource(`/api/v1/projects/${id}/events`);
      source.addEventListener('ready', () => {
        delay = 1000;
        setLive(true);
        // Anything may have happened while disconnected.
        refetch();
      });
      source.addEventListener('update', (m) => {
        const e = JSON.parse((m as MessageEvent<string>).data) as ProjectEvent;
        if (e.type === 'job') qc.setQueryData<JobDto[]>(qk.jobs(id), (l) => put(l, e.job, 'start'));
        else qc.setQueryData<AssetDto[]>(qk.assets(id), (l) => l?.map((a) => (a.id === e.asset.id ? e.asset : a)));
        // A finished job may have produced files, a plan or a model.
        void qc.invalidateQueries({ queryKey: qk.project(id), exact: !(e.type === 'job' && isTerminal(e.job.status)) });
      });
      source.onerror = () => {
        setLive(false);
        // The browser retries dropped connections. It gives up for good on an error status, such as a proxy's 502.
        if (source?.readyState === EventSource.CLOSED && !closed) {
          timer = setTimeout(connect, delay);
          delay = Math.min(delay * 2, 30_000);
        }
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      source?.close();
    };
  }, [id, qc]);
  return live;
}
