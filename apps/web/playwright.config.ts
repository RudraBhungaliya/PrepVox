import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('Set TEST_DATABASE_URL to a migrated Postgres database to run the browser tests.');

/** `E2E_LLM=1` points the API at a stand-in model server; otherwise the built-in rules run. */
const withModel = process.env.E2E_LLM === '1';
const API = 4020;
const WEB = 3120;
const MODEL = 4021;
// Empty values override a developer's own keys, so tests never call paid services.
const apiEnv = {
  DATABASE_URL: databaseUrl,
  API_PORT: String(API),
  WEB_ORIGIN: `http://localhost:${WEB}`,
  REDIS_URL: '',
  DEEPGRAM_API_KEY: '',
  LLM_REASONING_EFFORT: '',
  LLM_API_KEY: withModel ? 'test' : '',
  LLM_BASE_URL: `http://127.0.0.1:${MODEL}`,
};
const webEnv = { API_URL: `http://127.0.0.1:${API}`, NEXT_PUBLIC_WS_URL: `ws://127.0.0.1:${API}` };

export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${WEB}`,
    channel: 'chrome',
    trace: 'retain-on-failure',
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
  },
  webServer: [
    ...(withModel ? [{ command: `node e2e/model-server.mjs ${MODEL}`, port: MODEL }] : []),
    { command: 'pnpm --filter @prepvox/api exec tsx src/server.ts', port: API, env: apiEnv },
    { command: `pnpm exec next dev -p ${WEB}`, port: WEB, env: webEnv },
  ],
});
