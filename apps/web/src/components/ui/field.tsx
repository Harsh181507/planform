import { useId } from 'react';
import { cn } from '@/lib/cn';

type Props = React.ComponentProps<'input'> & { label: string; error?: string; hint?: string };
export function Field({ label, error, hint, className, id, ...props }: Props) {
  const auto = useId();
  const fid = id ?? auto;
  const note = error ?? hint;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={fid} className="text-sm font-medium">{label}</label>
      <input
        id={fid} aria-invalid={!!error} aria-describedby={note ? `${fid}-note` : undefined}
        className={cn('h-10 w-full rounded-sm border border-line-strong bg-board px-3 placeholder:text-muted/60 aria-invalid:border-bad', className)}
        {...props}
      />
      {note && <p id={`${fid}-note`} className={cn('text-sm', error ? 'text-bad' : 'text-muted')}>{note}</p>}
    </div>
  );
}

export function FormError({ children }: { children?: React.ReactNode }) {
  return <div role="alert" className="empty:hidden">{children && <p className="rounded-sm border border-bad/50 px-3 py-2 text-sm text-bad">{children}</p>}</div>;
}
