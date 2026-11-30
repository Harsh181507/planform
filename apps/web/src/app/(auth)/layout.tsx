import { Wordmark } from '@/components/wordmark';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto grid min-h-dvh max-w-md content-center gap-10 px-5 py-12">
      <Wordmark />
      <main>{children}</main>
    </div>
  );
}
