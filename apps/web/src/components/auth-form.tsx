'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from '@planform/contracts';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { api, ApiFailure } from '@/lib/api';
import { qk } from '@/lib/hooks';
import { Button } from './ui/button';
import { Field, FormError } from './ui/field';

/** Only paths inside this app. "//host" and "/\host" are other sites to a browser. */
export const safeNext = (raw: string | null) => (raw && /^\/(?![/\\])/.test(raw) ? raw : '/dashboard');

function useFinish() {
  const router = useRouter(), qc = useQueryClient(), next = safeNext(useSearchParams().get('next'));
  return (user: Awaited<ReturnType<typeof api.me>>) => {
    // A previous account's data must not flash up.
    qc.clear();
    qc.setQueryData(qk.me, user);
    router.replace(next);
  };
}

export function LoginForm() {
  const [error, setError] = useState<string>();
  const finish = useFinish();
  const f = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  const submit = f.handleSubmit(async (v) => {
    setError(undefined);
    try {
      finish(await api.login(v));
    } catch (e) {
      setError((e as Error).message);
    }
  });
  return (
    <form onSubmit={submit} noValidate method="post" className="grid gap-5">
      <h1 className="text-3xl">Sign in</h1>
      <FormError>{error}</FormError>
      <Field label="Email" type="email" autoComplete="email" error={f.formState.errors.email?.message} {...f.register('email')} />
      <Field label="Password" type="password" autoComplete="current-password" error={f.formState.errors.password?.message} {...f.register('password')} />
      <Button type="submit" disabled={f.formState.isSubmitting}>{f.formState.isSubmitting ? 'Signing in' : 'Sign in'}</Button>
      <p className="text-muted">New here? <Link className="text-pencil underline underline-offset-4" href="/register">Create an account</Link></p>
    </form>
  );
}

export function RegisterForm() {
  const [error, setError] = useState<string>();
  const finish = useFinish();
  const f = useForm<RegisterInput>({ resolver: zodResolver(registerSchema), defaultValues: { name: '', email: '', password: '' } });
  const submit = f.handleSubmit(async (v) => {
    setError(undefined);
    try {
      finish(await api.register(v));
    } catch (e) {
      const fields = e instanceof ApiFailure ? e.fields : {};
      const known = (['name', 'email', 'password'] as const).filter((k) => fields[k]);
      known.forEach((k) => f.setError(k, { message: fields[k] }));
      if (!known.length) setError((e as Error).message);
    }
  });
  return (
    <form onSubmit={submit} noValidate method="post" className="grid gap-5">
      <h1 className="text-3xl">Create your account</h1>
      <FormError>{error}</FormError>
      <Field label="Name" autoComplete="name" error={f.formState.errors.name?.message} {...f.register('name')} />
      <Field label="Email" type="email" autoComplete="email" error={f.formState.errors.email?.message} {...f.register('email')} />
      <Field label="Password" type="password" autoComplete="new-password" hint="At least 10 characters" error={f.formState.errors.password?.message} {...f.register('password')} />
      <Button type="submit" disabled={f.formState.isSubmitting}>{f.formState.isSubmitting ? 'Creating account' : 'Create account'}</Button>
      <p className="text-muted">Already registered? <Link className="text-pencil underline underline-offset-4" href="/login">Sign in</Link></p>
    </form>
  );
}
