'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiFailure } from './api';
import { useScene } from './scene-store';

const DELAY_MS = 400;

/** Sends edits in order, one batch at a time. The server applies the same operations with the same code. */
export function useSceneSync(projectId: string) {
  const waiting = useScene((s) => s.outbox.length);
  const [error, setError] = useState<ApiFailure | null>(null);
  const running = useRef<Promise<void> | null>(null);

  const flush = useCallback(async (): Promise<void> => {
    if (running.current) await running.current.catch(() => undefined);
    const run = (async () => {
      while (useScene.getState().projectId === projectId && useScene.getState().outbox.length) {
        const s = useScene.getState();
        const r = await api.patchScene(projectId, s.revision, s.take());
        useScene.getState().accepted(r.revision, r.dirty);
      }
    })();
    running.current = run;
    try {
      await run;
      setError(null);
    } catch (e) {
      setError(e as ApiFailure);
      throw e;
    } finally {
      if (running.current === run) running.current = null;
    }
  }, [projectId]);

  const stuck = error !== null && error.status >= 400 && error.status < 500 && error.status !== 429;
  useEffect(() => {
    if (!waiting || stuck) return;
    const t = setTimeout(() => void flush().catch(() => undefined), error ? 3000 : DELAY_MS);
    return () => clearTimeout(t);
  }, [waiting, stuck, error, flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (useScene.getState().outbox.length) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => {
      removeEventListener('beforeunload', warn);
      void flush().catch(() => undefined);
    };
  }, [flush]);

  /** Gives up on edits the server refused and shows what it has. */
  const reload = useCallback(async () => {
    useScene.getState().load(projectId, await api.working(projectId));
    setError(null);
  }, [projectId]);
  return { flush, error, stuck, reload, pending: waiting > 0 };
}
