'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Problem } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Field, FormError } from '@/components/ui/field';
import { api, type ApiFailure } from '@/lib/api';
import { useMe } from '@/lib/hooks';

const SESSIONS = ['sessions'] as const;
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function Account() {
  const me = useMe();
  return (
    <div className="grid max-w-2xl gap-12">
      <header className="grid gap-1"><h1 className="text-3xl">Your account</h1><p className="text-muted">{me.data?.email}</p></header>
      <Password />
      <Sessions />
      <DeleteAccount />
    </div>
  );
}

function Password() {
  const qc = useQueryClient();
  const [current, setCurrent] = useState(''), [next, setNext] = useState('');
  const save = useMutation<void, ApiFailure>({
    mutationFn: () => api.changePassword({ currentPassword: current, newPassword: next }),
    onSuccess: () => { setCurrent(''); setNext(''); void qc.invalidateQueries({ queryKey: SESSIONS }); },
  });
  const fields = save.error?.fields ?? {};
  return (
    <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <h2 className="text-xl">Password</h2>
      <FormError>{save.error && !Object.keys(fields).length ? save.error.message : undefined}</FormError>
      <Field label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => { setCurrent(e.target.value); if (save.isSuccess) save.reset(); }} error={fields.password ?? fields.currentPassword} />
      <Field label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => { setNext(e.target.value); if (save.isSuccess) save.reset(); }} error={fields.newPassword} hint="At least 10 characters. Every other device is signed out." />
      <div className="flex items-center gap-4">
        <Button type="submit" variant="outline" disabled={!current || next.length < 10 || save.isPending}>Change password</Button>
        <span role="status" className="text-sm text-good">{save.isSuccess ? 'Changed' : ''}</span>
      </div>
    </form>
  );
}

function Sessions() {
  const qc = useQueryClient(), list = useQuery({ queryKey: SESSIONS, queryFn: api.sessions });
  const done = { onSuccess: () => void qc.invalidateQueries({ queryKey: SESSIONS }) };
  const end = useMutation({ mutationFn: api.endSession, ...done }), endOthers = useMutation({ mutationFn: api.endOtherSessions, ...done });
  const error = list.error ?? end.error ?? endOthers.error;
  return (
    <section className="grid gap-4" aria-labelledby="devices">
      <h2 id="devices" className="text-xl">Where you are signed in</h2>
      {error && <Problem error={error} onRetry={() => void list.refetch()} />}
      <ul className="border-t border-line">
        {list.data?.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
            <span><span className="block">{s.device}{s.current && <span className="text-good">, this one</span>}</span><span className="text-sm text-muted">Last used {when.format(new Date(s.lastSeenAt))}</span></span>
            {!s.current && <Button size="sm" variant="ghost" disabled={end.isPending} aria-label={`Sign out ${s.device}`} onClick={() => end.mutate(s.id)}>Sign out</Button>}
          </li>
        ))}
      </ul>
      {(list.data?.length ?? 0) > 1 && <Button variant="outline" className="justify-self-start" disabled={endOthers.isPending} onClick={() => endOthers.mutate()}>Sign out everywhere else</Button>}
    </section>
  );
}

function DeleteAccount() {
  const router = useRouter(), qc = useQueryClient();
  const [password, setPassword] = useState('');
  const remove = useMutation<void, ApiFailure>({
    mutationFn: () => api.deleteAccount(password),
    onSuccess: () => { router.replace('/'); qc.clear(); },
  });
  const wrong = remove.error?.fields.password;
  return (
    <section className="grid justify-items-start gap-4 border-t border-line pt-8">
      <h2 className="text-xl">Delete account</h2>
      <p className="text-muted">Removes your account, every project and every file. Backups of this server keep them until they expire.</p>
      <Dialog onOpenChange={() => { setPassword(''); remove.reset(); }}>
        <DialogTrigger asChild><Button variant="danger">Delete account</Button></DialogTrigger>
        <DialogContent title="Delete your account?" description="Enter your password to confirm. This cannot be undone.">
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); remove.mutate(); }}>
            <FormError>{wrong ? undefined : remove.error?.message}</FormError>
            <Field label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={wrong} />
            <Button type="submit" variant="danger" disabled={!password || remove.isPending}>Delete account and everything in it</Button>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
