'use client';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SignedIn } from '@/components/signed-in';
import { Button } from '@/components/ui/button';
import { Wordmark } from '@/components/wordmark';
import { api } from '@/lib/api';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter(), qc = useQueryClient();
  const signOut = async () => {
    await api.logout();
    router.replace('/');
    qc.clear();
  };
  return (
    <SignedIn>
      {(me) => (
        <div className="min-h-dvh">
          <header className="border-b border-line">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3 sm:px-8">
              <Wordmark href="/dashboard" />
              <div className="flex min-w-0 items-center gap-3">
                <Link href="/account" className="max-w-40 truncate text-sm text-muted underline-offset-4 hover:text-text hover:underline">{me.name}</Link>
                <Button variant="ghost" size="sm" onClick={signOut}>Sign out</Button>
              </div>
            </div>
          </header>
          <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8">{children}</main>
        </div>
      )}
    </SignedIn>
  );
}
