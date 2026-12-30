import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import type { PrismaClient } from '@prepvox/db';
import { MAX_RESUME_BYTES, type Capabilities } from '@prepvox/shared';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import { currentUserId, identifyUsers } from './auth';
import type { Config } from './config';
import { AppError, tooMany } from './errors';
import { ReportService } from './evaluation/evaluate';
import type { LiveStore } from './interview/store';
import { startSweeping } from './interview/sweep';
import type { Llm } from './llm';
import type { Mailer } from './mailer';
import { accountRoutes } from './routes/account';
import { blueprintRoutes } from './routes/blueprints';
import { progressRoutes } from './routes/progress';
import { resumeRoutes } from './routes/resumes';
import { sessionRoutes } from './routes/sessions';
import type { VoiceProvider } from './voice';

export type Deps = {
  config: Config;
  db: PrismaClient;
  llm: Llm | null;
  voice: VoiceProvider | null;
  store: LiveStore;
  mailer: Mailer | null;
};

export async function buildApp(deps: Deps, options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ bodyLimit: 512 * 1024, trustProxy: deps.config.TRUST_PROXY ?? false, ...options });

  app.setErrorHandler((error, request, reply) => {
    const fail = (status: number, code: string, message: string) =>
      reply.code(status).send({ error: { code, message } });
    if (error instanceof AppError) return fail(error.statusCode, error.code, error.message);
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
      return fail(400, 'INVALID_INPUT', `${where}${issue?.message ?? 'Invalid input'}`);
    }
    const { statusCode = 500, code = '', message } = error as Error & { statusCode?: number; code?: string };
    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      return fail(413, 'FILE_TOO_LARGE', 'That file is over 5 MB. Export a smaller PDF or paste the text.');
    }
    if (statusCode === 429) return fail(429, 'RATE_LIMITED', tooMany().message);
    if (statusCode < 500) return fail(statusCode, 'BAD_REQUEST', message);
    request.log.error({ err: error }, 'request failed');
    return fail(500, 'INTERNAL', 'Something went wrong on our side. Try again.');
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'No such endpoint.' } }),
  );

  await app.register(cookie, { secret: deps.config.SESSION_SECRET });
  identifyUsers(app, deps.db);
  await app.register(rateLimit, {
    max: 200,
    timeWindow: '1 minute',
    ...(deps.store.redis && { redis: deps.store.redis, nameSpace: 'prepvox:rate:' }),
    // A Redis outage must not take the app down with it.
    skipOnError: true,
    hook: 'preHandler',
    keyGenerator: (request) => currentUserId(request) ?? request.ip,
  });
  await app.register(multipart, { limits: { fileSize: MAX_RESUME_BYTES, files: 1, fields: 5 } });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.get('/health', async () => {
    await deps.db.$queryRaw`SELECT 1`;
    return { ok: true };
  });
  app.get('/capabilities', async (): Promise<Capabilities> => ({
    llm: deps.llm !== null,
    stt: deps.voice ? 'deepgram' : 'browser',
    tts: deps.voice ? 'deepgram' : 'browser',
    email: deps.mailer !== null,
  }));
  const reports = new ReportService(deps.db, deps.llm, app.log, deps.store);
  app.addHook('onClose', () => reports.drain());
  if (deps.config.NODE_ENV !== 'test') startSweeping(app, deps, reports);
  await accountRoutes(app, deps);
  await resumeRoutes(app, deps);
  await blueprintRoutes(app, deps);
  await sessionRoutes(app, deps, reports);
  await progressRoutes(app, deps);
  return app;
}
