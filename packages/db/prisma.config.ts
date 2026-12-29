import { existsSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

const envFile = path.join(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'pnpm seed' },
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgresql://prepvox:prepvox@localhost:5432/prepvox',
  },
});
