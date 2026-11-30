import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const root = resolve(process.cwd(), '../..');

const csp = [
  "default-src 'self'",
  // Next inlines its bootstrap scripts. React's dev build also needs eval.
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  turbopack: { root },
  poweredByHeader: false,
  // Compression would buffer Server-Sent Events when the dev server proxies the API. Nginx compresses in production.
  compress: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: csp },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
      ],
    }];
  },
  // Development only. In production Nginx routes /api before a request reaches Next.
  async rewrites() {
    const api = process.env.API_ORIGIN;
    return api ? [{ source: '/api/:path*', destination: `${api}/api/:path*` }] : [];
  },
};
export default config;
