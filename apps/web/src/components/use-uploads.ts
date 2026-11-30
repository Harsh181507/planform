'use client';
import { useQueryClient } from '@tanstack/react-query';
import type { AssetDto, JobDto } from '@planform/contracts';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { uploadFile } from '@/lib/api';
import { qk } from '@/lib/hooks';

export interface Upload { key: string; file: File; progress: number; error: string | null }
const PARALLEL = 3;

/** Uploads run a few at a time. Finished ones move into the project's file list. */
export function useUploads(projectId: string) {
  const qc = useQueryClient();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const items = useRef<Upload[]>([]);
  const running = useRef(new Map<string, AbortController>());

  const pump = useCallback(() => {
    for (const u of items.current) {
      if (running.current.size >= PARALLEL) break;
      if (u.error || running.current.has(u.key)) continue;
      const abort = new AbortController();
      running.current.set(u.key, abort);
      uploadFile(projectId, u.file, (p) => { u.progress = p; redraw(); }, abort.signal)
        .then(({ asset, job }) => {
          items.current = items.current.filter((x) => x !== u);
          // A live event may already have delivered a newer copy.
          const add = <T extends { id: string }>(l: T[] | undefined, x: T) => (l?.some((y) => y.id === x.id) ? l : [...(l ?? []), x]);
          qc.setQueryData<AssetDto[]>(qk.assets(projectId), (l) => add(l, asset));
          qc.setQueryData<JobDto[]>(qk.jobs(projectId), (l) => add(l, job));
          // The worker can finish before this response arrives, so settle on what the server says.
          void qc.invalidateQueries({ queryKey: qk.project(projectId) });
        })
        .catch((e: Error) => { u.error = e.message; })
        .finally(() => { running.current.delete(u.key); redraw(); pump(); });
    }
    redraw();
  }, [projectId, qc]);

  const add = useCallback((files: Iterable<File>) => {
    for (const file of files) items.current = [...items.current, { key: crypto.randomUUID?.() ?? String(Math.random()), file, progress: 0, error: null }];
    pump();
  }, [pump]);

  const dismiss = useCallback((key: string) => {
    running.current.get(key)?.abort();
    items.current = items.current.filter((u) => u.key !== key);
    redraw();
  }, []);

  useEffect(() => {
    const active = running.current;
    return () => active.forEach((a) => a.abort());
  }, []);

  return { uploads: items.current, add, dismiss };
}
