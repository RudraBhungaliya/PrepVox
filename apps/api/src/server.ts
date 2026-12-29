import { createDb } from '@prepvox/db';
import { buildApp } from './app';
import { loadConfig } from './config';
import { createLlm } from './llm';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const app = await buildApp({ config, db, llm: createLlm(config) }, { logger: true });

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await app.close();
    await db.$disconnect();
    process.exit(0);
  });
}

await app.listen({ host: config.API_HOST, port: config.API_PORT });
if (!config.LLM_API_KEY) app.log.warn('LLM_API_KEY is not set: using built-in rules instead of a model');
