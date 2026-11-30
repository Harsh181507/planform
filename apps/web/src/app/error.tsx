'use client';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { reportError } from '@/lib/report-error';

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { reportError(error); }, [error]);
  return (
    <main className="mx-auto grid max-w-lg gap-4 p-8">
      <h1 className="text-2xl">This page stopped working</h1>
      <p className="text-muted">Nothing you saved is lost. The problem has been recorded.</p>
      <Button className="justify-self-start" onClick={reset}>Try again</Button>
    </main>
  );
}
