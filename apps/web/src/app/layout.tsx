import '@fontsource-variable/archivo/wdth.css';
import './globals.css';
import type { Metadata } from 'next';
import { ErrorReporter } from '@/components/error-reporter';
import { Providers } from '@/components/providers';

export const metadata: Metadata = {
  title: { default: 'Planform', template: '%s | Planform' },
  description: 'Turn floor plans and room photos into editable 3D spaces.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body><ErrorReporter /><Providers>{children}</Providers></body>
    </html>
  );
}
