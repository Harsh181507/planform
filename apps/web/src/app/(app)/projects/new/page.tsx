'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { createProjectSchema, type CreateProjectInput } from '@planform/contracts';
import { Camera, DraftingCompass } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { TypePicker } from '@/components/type-picker';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { api } from '@/lib/api';

const SOURCES = [
  { value: 'FLOOR_PLAN', icon: DraftingCompass, title: 'Floor plan', text: 'A drawing as PNG, JPEG, WebP, PDF or DXF.' },
  { value: 'ROOM_PHOTOS', icon: Camera, title: 'Room photos', text: 'Photos of an existing space as JPEG, PNG or WebP.' },
] as const;

export default function NewProject() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const f = useForm<CreateProjectInput>({
    resolver: zodResolver(createProjectSchema), defaultValues: { projectName: '', projectType: 'APARTMENT', sourceType: 'FLOOR_PLAN' },
  });
  const submit = f.handleSubmit(async (v) => {
    setError(undefined);
    try {
      router.push(`/projects/${(await api.createProject(v)).id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  });
  return (
    <form onSubmit={submit} noValidate className="grid max-w-2xl gap-8">
      <h1 className="text-3xl">New project</h1>
      <FormError>{error}</FormError>
      <Field label="Project name" placeholder="Lakeside apartment" maxLength={120} error={f.formState.errors.projectName?.message} {...f.register('projectName')} />
      <Controller control={f.control} name="sourceType" render={({ field }) => (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">What are you starting from?</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {SOURCES.map((s) => (
              <label key={s.value} className="grid cursor-pointer gap-1 rounded-md border border-line-strong p-4 has-checked:border-trace has-checked:bg-panel has-focus-visible:outline-2 has-focus-visible:outline-pencil">
                <input type="radio" name={field.name} className="sr-only" checked={field.value === s.value} onChange={() => field.onChange(s.value)} />
                <span className="flex items-center gap-2 text-lg"><s.icon className="size-5" aria-hidden />{s.title}</span>
                <span className="text-sm text-muted">{s.text}</span>
              </label>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">This cannot be changed later.</p>
        </fieldset>
      )} />
      <Controller control={f.control} name="projectType" render={({ field }) => <TypePicker value={field.value} onChange={field.onChange} />} />
      <div className="flex gap-3">
        <Button type="submit" disabled={f.formState.isSubmitting}>Create project</Button>
        <Button asChild variant="ghost"><Link href="/dashboard">Cancel</Link></Button>
      </div>
    </form>
  );
}
