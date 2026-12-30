import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

const root = path.join(import.meta.dirname, '../..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiUrl = process.env.API_URL || 'http://127.0.0.1:4000';
const wsUrl = process.env.NEXT_PUBLIC_WS_URL || 'ws://127.0.0.1:4000';
const dev = process.env.NODE_ENV === 'development';

/** Pages are prerendered, so Next's own inline scripts cannot carry a nonce and need 'unsafe-inline'. */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  // Spoken replies are played from blobs.
  "media-src 'self' blob:",
  `connect-src 'self' ${new URL(wsUrl).origin}${dev ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  // Planning questions can take a minute when the model is slow. The default gives up at 30 seconds.
  experimental: { proxyTimeout: 90_000 },
  // Browser tests build into their own folder.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  poweredByHeader: false,
  transpilePackages: ['@prepvox/shared'],
  turbopack: { root },
  env: { NEXT_PUBLIC_WS_URL: wsUrl },
  // Same-origin API calls keep the guest cookie first-party and need no CORS setup.
  rewrites: async () => [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        // Browsers ignore this over plain HTTP, so local use is unaffected.
        ...(dev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }]),
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=()' },
      ],
    },
  ],
};

export default config;
