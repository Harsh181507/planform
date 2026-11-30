import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 px-5">
      <h1 className="text-3xl">This page does not exist</h1>
      <Link href="/dashboard" className="text-pencil underline underline-offset-4">Go to your projects</Link>
    </main>
  );
}
