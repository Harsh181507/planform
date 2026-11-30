import { cn } from '@/lib/cn';

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} className="h-1 overflow-hidden rounded-full bg-raised">
      <div className="h-full bg-pencil transition-[width] duration-300" style={{ width: `${value}%` }} />
    </div>
  );
}

const DOT = { muted: 'bg-line-strong', pencil: 'bg-pencil', good: 'bg-good', bad: 'bg-bad' };
export function Status({ tone, children, className }: { tone: keyof typeof DOT; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-sm text-muted', className)}>
      <span className={cn('size-2 shrink-0 rounded-full', DOT[tone])} aria-hidden />
      {children}
    </span>
  );
}

export function Problem({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div role="alert" className="grid justify-items-start gap-3 rounded-md border border-line bg-panel p-6">
      <p>{error.message}</p>
      {onRetry && <button type="button" onClick={onRetry} className="text-pencil underline underline-offset-4">Try again</button>}
    </div>
  );
}
