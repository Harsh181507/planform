'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiFailure } from './api';
import { qk } from './hooks';
import { toSaveInput, usePlan } from './plan-store';

const DELAY_MS = 1000;

/** Saves a moment after the last edit. Saves never overlap, because each needs the revision the one before returned. */
export function useAutosave(projectId: string) {
  const qc = useQueryClient();
  const edits = usePlan((s) => s.edits), savedEdits = usePlan((s) => s.savedEdits);
  const [error, setError] = useState<ApiFailure | null>(null);
  const running = useRef<Promise<void> | null>(null);

  const flush = useCallback(async (): Promise<void> => {
    if (running.current) await running.current.catch(() => undefined);
    const s = usePlan.getState();
    if (s.projectId !== projectId || s.edits === s.savedEdits) return;
    const run = (async () => {
      const at = s.edits;
      const dto = await api.savePlan(projectId, toSaveInput());
      usePlan.getState().saved(dto.revision, at);
      qc.setQueryData(qk.plan(projectId), dto);
    })();
    running.current = run;
    try {
      await run;
      setError(null);
    } catch (e) {
      setError(e as ApiFailure);
      throw e;
    } finally {
      running.current = null;
    }
  }, [projectId, qc]);

  useEffect(() => {
    // After a conflict nothing can be saved until the person reloads.
    if (edits === savedEdits || error?.code === 'REVISION_CONFLICT') return;
    const t = setTimeout(() => void flush().catch(() => undefined), DELAY_MS);
    return () => clearTimeout(t);
  }, [edits, savedEdits, error, flush]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      const s = usePlan.getState();
      if (s.edits !== s.savedEdits) e.preventDefault();
    };
    addEventListener('beforeunload', warn);
    return () => {
      removeEventListener('beforeunload', warn);
      void flush().catch(() => undefined);
    };
  }, [flush]);

  return { flush, error, pending: edits !== savedEdits };
}
