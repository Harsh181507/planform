'use client';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

export function NumberField({ label, value, onCommit, unit = 'm', digits = 2, min = -2000, max = 2000, note }: {
  label: string; value: number; onCommit: (v: number) => boolean | void; unit?: string; digits?: number; min?: number; max?: number; note?: string;
}) {
  const shown = value.toFixed(digits);
  const [text, setText] = useState(shown), [bad, setBad] = useState(false);
  useEffect(() => { setText(shown); setBad(false); }, [shown]);
  const commit = () => {
    if (text === shown) return;
    const v = Number(text.replace(',', '.'));
    if (!text.trim() || !Number.isFinite(v) || v < min || v > max || onCommit(v) === false) setBad(true);
  };
  return (
    <label className="grid grid-cols-[1fr_6.5rem] items-center gap-3 text-sm">
      <span>{label}{note && <span className="block text-muted">{note}</span>}</span>
      <span className="relative">
        <input value={text} aria-label={label} inputMode="decimal" aria-invalid={bad} onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={commit}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setText(shown); setBad(false); } }}
          className={cn('h-8 w-full rounded-sm border border-line-strong bg-board pl-2 pr-8 text-right tabular-nums', bad && 'border-bad')} />
        <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted">{unit}</span>
      </span>
    </label>
  );
}
