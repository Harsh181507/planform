'use client';
import { useEffect } from 'react';
import { reportError } from '@/lib/report-error';

export function ErrorReporter() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => reportError(e.error ?? e.message), onReject = (e: PromiseRejectionEvent) => reportError(e.reason);
    addEventListener('error', onError);
    addEventListener('unhandledrejection', onReject);
    return () => { removeEventListener('error', onError); removeEventListener('unhandledrejection', onReject); };
  }, []);
  return null;
}
