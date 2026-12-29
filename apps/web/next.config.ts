import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

const root = path.join(import.meta.dirname, '../..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiUrl = process.env.API_URL || 'http://127.0.0.1:4000';

const config: NextConfig = {
  // Planning questions can take a minute when the model is slow. The default gives up at 30 seconds.
  experimental: { proxyTimeout: 90_000 },
  transpilePackages: ['@prepvox/shared'],
  turbopack: { root },
  env: { NEXT_PUBLIC_WS_URL: process.env.NEXT_PUBLIC_WS_URL || 'ws://127.0.0.1:4000' },
  // Same-origin API calls keep the guest cookie first-party and need no CORS setup.
  rewrites: async () => [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=()' },
      ],
    },
  ],
};

export default config;
