'use client';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { parseLength, showLength } from '@/lib/measure';
import { usePlan } from '@/lib/plan-store';

/** Accepts metric and imperial. Applies on Enter or when left, and shows what was understood. */
export function LengthField({ label, meters, onCommit, note, min = 0.01, max = 1000 }: {
  label: string; meters: number; onCommit: (m: number) => void; note?: string; min?: number; max?: number;
}) {
  const units = usePlan((s) => s.units);
  const shown = showLength(meters, units);
  const [text, setText] = useState(shown), [bad, setBad] = useState(false);
  useEffect(() => { setText(shown); setBad(false); }, [shown]);
  const commit = () => {
    if (text === shown) return;
    const m = parseLength(text, units);
    if (m === null || m < min || m > max) return setBad(true);
    onCommit(m);
    setText(showLength(m, units));
  };
  return (
    <label className="grid grid-cols-[1fr_7.5rem] items-center gap-x-3 gap-y-1 text-sm">
      <span>{label}{note && <span className="block text-muted">{note}</span>}</span>
      <input value={text} onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={commit} aria-invalid={bad}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') commit(); if (e.key === 'Escape') setText(shown); }}
        className={cn('h-8 rounded-sm border border-line-strong bg-board px-2 text-right tabular-nums', bad && 'border-bad')} />
      {bad && <span role="alert" className="col-span-2 text-bad">Enter a length such as 3.42 m or 11&apos; 3&quot;</span>}
    </label>
  );
}
