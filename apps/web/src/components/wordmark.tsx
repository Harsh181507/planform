import Link from 'next/link';

/** A room seen in plan, with its door opening. */
export function Wordmark({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 text-lg font-medium tracking-tight">
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4">
        <path d="M3 13V3h18v18H11" />
        <path d="M3 21v-8M3 21A8 8 0 0 0 11 21" stroke="var(--color-trace)" strokeWidth="1.6" />
      </svg>
      Planform
    </Link>
  );
}
