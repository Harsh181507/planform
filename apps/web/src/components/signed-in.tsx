'use client';
import type { UserDto } from '@planform/contracts';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ApiFailure } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import { Problem } from './ui/bits';

/** Convenience only. The API enforces access on every request. */
export function SignedIn({ children }: { children: (me: UserDto) => React.ReactNode }) {
  const me = useMe(), router = useRouter(), path = usePathname();
  const signedOut = me.error instanceof ApiFailure && me.error.status === 401;
  useEffect(() => {
    if (signedOut) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [signedOut, path, router]);
  if (me.error && !signedOut) return <main className="mx-auto max-w-lg p-8"><Problem error={me.error} onRetry={() => void me.refetch()} /></main>;
  if (!me.data) return <p className="p-8 text-muted">Loading</p>;
  return <>{children(me.data)}</>;
}
