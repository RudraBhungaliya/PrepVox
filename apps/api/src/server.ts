import { createDb } from '@prepvox/db';
import { buildApp } from './app';
import { loadConfig } from './config';
import { createMemoryStore, createRedisStore } from './interview/store';
import { createLlm } from './llm';
import { createMailer } from './mailer';
import { createDeepgram } from './voice';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const store = config.REDIS_URL
  ? createRedisStore(config.REDIS_URL, (err) => console.error('Redis error:', err.message))
  : createMemoryStore();
const app = await buildApp(
  { config, db, store, llm: createLlm(config), voice: createDeepgram(config), mailer: createMailer(config) },
  // The socket URL carries a ticket, so leave query strings out of the logs.
  { logger: { serializers: { req: (req) => ({ method: req.method, url: req.url?.split('?')[0] }) } } },
);

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await app.close();
    await store.close();
    await db.$disconnect();
    process.exit(0);
  });
}

await app.listen({ host: config.API_HOST, port: config.API_PORT });
if (config.NODE_ENV === 'production' && !config.TRUST_PROXY) {
  app.log.warn('TRUST_PROXY is not set: if there is a proxy in front, all new visitors share one rate limit');
}
if (!config.LLM_API_KEY) app.log.warn('LLM_API_KEY is not set: using built-in rules instead of a model');
