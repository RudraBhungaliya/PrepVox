import type { Prisma } from '@prepvox/db';
import {
  ClientMessage,
  DRILL_DURATION_MIN,
  SESSIONS_PER_PAGE,
  QuestionGraph,
  ResumeProfile,
  SessionMode,
  type ReportState,
  type ServerMessage,
  type SessionDto,
  type SessionSummary,
} from '@prepvox/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { currentUserId, requireUserId } from '../auth';
import type { Config } from '../config';
import { AppError, notFound } from '../errors';
import { groupAnswers, toReportDto, type ReportService } from '../evaluation/evaluate';
import { completeSession, isOverdue, toTurn } from '../interview/lifecycle';
import { relaySpeech } from '../interview/listen';
import { InterviewRunner } from '../interview/runner';
import { mintTicket, verifyTicket } from '../interview/ticket';
import { spokenTerms } from '../voice';
import { toBlueprintDto } from './blueprints';
import { EXPENSIVE, IdParams } from './resumes';

export const sessionInclude = {
  blueprint: true,
  turns: { orderBy: { timestampMs: 'asc' } },
} satisfies Prisma.InterviewSessionInclude;
const include = sessionInclude;
type SessionWithTurns = Prisma.InterviewSessionGetPayload<{ include: typeof sessionInclude }>;

/** The closing line is spoken just after the session completes. */
const SPEAK_AFTER_END_MS = 60_000;

/** Development servers move to another port when theirs is taken, so any local one is trusted there. */
export function allowedOrigin(config: Pick<Config, 'NODE_ENV' | 'WEB_ORIGIN'>, origin?: string): boolean {
  if (!origin || origin === config.WEB_ORIGIN) return true;
  return config.NODE_ENV === 'development' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
}

export function toSessionDto(row: SessionWithTurns): SessionDto {
  return {
    id: row.id,
    blueprint: toBlueprintDto(row.blueprint),
    status: row.status,
    mode: row.mode,
    parentSessionId: row.parentSessionId,
    startedAt: row.startedAt?.toISOString() ?? null,
    endedAt: row.endedAt?.toISOString() ?? null,
    durationSec: row.durationSec,
    transcript: row.turns.map(toTurn),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function sessionRoutes(app: FastifyInstance, deps: Deps, reports: ReportService) {
  const { db, config, voice, store, llm } = deps;
  const onCompleted = (id: string) => reports.ensure(id);

  async function owned(request: FastifyRequest): Promise<SessionWithTurns> {
    const { id } = IdParams.parse(request.params);
    const where = { id, blueprint: { resume: { userId: requireUserId(request) } } };
    const row = await db.interviewSession.findFirst({ where, include });
    if (!row) throw notFound('Interview');
    if (!isOverdue(row)) return row;
    if (await completeSession(db, row)) onCompleted(row.id);
    return db.interviewSession.findUniqueOrThrow({ where: { id }, include });
  }

  app.post('/blueprints/:id/sessions', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const { mode } = z.object({ mode: SessionMode.default('VOICE') }).parse(request.body ?? {});
    const blueprint = await db.interviewBlueprint.findFirst({
      where: { id, resume: { userId: requireUserId(request) } },
      select: { id: true },
    });
    if (!blueprint) throw notFound('Blueprint');
    const row = await db.interviewSession.create({ data: { blueprintId: id, mode }, include });
    return reply.code(201).send(toSessionDto(row));
  });

  /** Newest first, a page at a time. `after` is the last id of the page before. */
  app.get('/sessions', async (request): Promise<SessionSummary[]> => {
    const userId = currentUserId(request);
    const { after } = z.object({ after: z.uuid().optional() }).parse(request.query);
    if (!userId) return [];
    const rows = await db.interviewSession.findMany({
      where: { blueprint: { resume: { userId } } },
      include: { blueprint: true, report: { select: { overallScore: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: SESSIONS_PER_PAGE,
      ...(after && { cursor: { id: after }, skip: 1 }),
    });
    return rows.map((row) => ({
      id: row.id,
      targetRole: row.blueprint.targetRole,
      roundType: row.blueprint.roundType,
      isDrill: row.blueprint.isDrill,
      status: isOverdue(row) ? 'COMPLETED' : row.status,
      overallScore: row.report?.overallScore ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  app.get('/sessions/:id', async (request) => toSessionDto(await owned(request)));

  /** Deletes the transcript and report too. Its scores leave the progress page with it. */
  app.delete('/sessions/:id', async (request, reply) => {
    const { id, status, blueprint } = await owned(request);
    if (status === 'LIVE') throw new AppError(409, 'IN_PROGRESS', 'This interview is still open. End it before deleting it.');
    // A drill's questions were made for it alone. Others may be shared with a second attempt.
    if (blueprint.isDrill) await db.interviewBlueprint.deleteMany({ where: { id: blueprint.id } });
    else await db.interviewSession.deleteMany({ where: { id } });
    return reply.code(204).send();
  });

  app.post('/sessions/:id/ticket', async (request) => {
    const session = await owned(request);
    if (session.status !== 'CREATED' && session.status !== 'LIVE') {
      throw new AppError(409, 'SESSION_OVER', 'This interview has already ended.');
    }
    return { ticket: mintTicket(session.id, config.SESSION_SECRET) };
  });

  /** Ends the interview even if the live connection is gone. */
  app.post('/sessions/:id/end', async (request) => {
    const session = await owned(request);
    if (session.status === 'CREATED') throw new AppError(409, 'NOT_STARTED', 'This interview has not started yet.');
    if (await completeSession(db, session)) {
      await store.delete(session.id);
      onCompleted(session.id);
    }
    return toSessionDto(await owned(request));
  });

  app.get('/sessions/:id/report', async (request): Promise<ReportState> => {
    const session = await owned(request);
    if (session.status !== 'COMPLETED') throw new AppError(409, 'NOT_FINISHED', 'Finish the interview to see your report.');
    const report = await db.evaluationReport.findUnique({ where: { sessionId: session.id } });
    if (report) return { state: 'ready', report: toReportDto(report) };
    const { nodes } = QuestionGraph.parse(session.blueprint.questionGraphJson);
    if (!groupAnswers(nodes, session.turns.map(toTurn)).length) return { state: 'no_answers' };
    // Also covers a report lost to a restart.
    reports.ensure(session.id);
    return { state: 'pending' };
  });

  /** Replaces a report written by the rules. Clearing it lets the usual path write it again, even after a restart. */
  app.post('/sessions/:id/report/rescore', { config: EXPENSIVE }, async (request, reply) => {
    const { id } = await owned(request);
    if (!llm) throw new AppError(409, 'LLM_NOT_CONFIGURED', 'AI review is not set up on this server.');
    const { count } = await db.evaluationReport.deleteMany({ where: { sessionId: id, engine: 'rules' } });
    if (!count) throw new AppError(409, 'NOTHING_TO_RESCORE', 'There is no rule-based report to review again.');
    reports.ensure(id);
    return reply.code(202).send({ state: 'pending' } satisfies ReportState);
  });

  /** Starts a short interview on a single question from an earlier one. */
  app.post('/sessions/:id/drills', { config: EXPENSIVE }, async (request, reply) => {
    const { questionNodeId } = z.object({ questionNodeId: z.string().max(40) }).parse(request.body);
    const { id: parentSessionId, blueprint, mode } = await owned(request);
    const node = QuestionGraph.parse(blueprint.questionGraphJson).nodes.find((n) => n.id === questionNodeId);
    if (!node) throw notFound('Question');
    const row = await db.interviewSession.create({
      data: {
        mode,
        parentSession: { connect: { id: parentSessionId } },
        blueprint: {
          create: {
            resumeId: blueprint.resumeId,
            targetRole: blueprint.targetRole,
            roundType: blueprint.roundType,
            difficulty: blueprint.difficulty,
            durationMin: DRILL_DURATION_MIN,
            focusAreas: [node.topic],
            questionGraphJson: { nodes: [node] },
            engine: blueprint.engine,
            isDrill: true,
          },
        },
      },
      include,
    });
    return reply.code(201).send(toSessionDto(row));
  });

  /** Voice calls cost money, so they only work around an interview in progress. */
  async function requireVoice(request: FastifyRequest) {
    const { status, endedAt } = await owned(request);
    const justEnded = endedAt !== null && Date.now() - endedAt.getTime() < SPEAK_AFTER_END_MS;
    if (status !== 'CREATED' && status !== 'LIVE' && !justEnded) {
      throw new AppError(409, 'SESSION_OVER', 'This interview has already ended.');
    }
    if (!voice) throw new AppError(404, 'VOICE_NOT_CONFIGURED', 'No hosted voice service is configured.');
    return voice;
  }

  app.post('/sessions/:id/voice/speak', async (request, reply) => {
    const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(request.body);
    const { audio, contentType } = await (await requireVoice(request)).speak(text);
    return reply.type(contentType).send(audio);
  });

  const listeners = new Map<string, () => void>();
  const connections = new Map<string, () => void>();
  store.onClaimed((connection) => {
    const [kind, id = ''] = connection.split(':');
    (kind === 'live' ? connections : listeners).get(id)?.();
  });

  /** Speech to text for one interview. Takes the same ticket as `/live`. */
  app.get('/listen', { websocket: true }, async (socket, request) => {
    const query = z.object({ ticket: z.string().max(300), sampleRate: z.coerce.number().int().min(8000).max(96_000) }).safeParse(request.query);
    const { origin } = request.headers;
    const sessionId = query.success && allowedOrigin(config, origin) ? verifyTicket(query.data.ticket, config.SESSION_SECRET) : null;
    if (!query.success || !sessionId || !voice) return socket.close(1008);
    const session = await db.interviewSession.findUnique({ where: { id: sessionId }, include: { blueprint: { include: { resume: { select: { parsedJson: true } } } } } });
    if (!session || (session.status !== 'CREATED' && session.status !== 'LIVE') || isOverdue(session)) return socket.close(1008);
    if (socket.readyState !== socket.OPEN) return;

    // One at a time per interview, and never far past its planned length.
    listeners.get(sessionId)?.();
    await store.claim(`listen:${sessionId}`);
    if (socket.readyState !== socket.OPEN) return;
    const terms = spokenTerms(ResumeProfile.parse(session.blueprint.resume.parsedJson));
    const stop = relaySpeech(socket, voice, query.data.sampleRate, terms, (session.blueprint.durationMin + 15) * 60_000);
    listeners.set(sessionId, stop);
    socket.on('close', () => {
      if (listeners.get(sessionId) === stop) listeners.delete(sessionId);
    });
  });

  app.get('/live', { websocket: true }, async (socket, request) => {
    const send = (message: ServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const reject = (message: string) => {
      send({ type: 'error', message, recoverable: false });
      socket.close(1008);
    };
    // Attach before awaiting anything, so early messages are not lost.
    let runner: InterviewRunner | null = null;
    const early: ClientMessage[] = [];
    socket.on('message', (raw: Buffer) => {
      let message: ClientMessage;
      try {
        message = ClientMessage.parse(JSON.parse(raw.toString()));
      } catch {
        return send({ type: 'error', message: 'That message could not be read.', recoverable: true });
      }
      if (runner) runner.handle(message);
      else if (early.length < 10) early.push(message);
    });

    const { origin } = request.headers;
    if (!allowedOrigin(config, origin)) return reject('This page is not allowed to connect.');
    const { ticket } = z.object({ ticket: z.string().max(300).catch('') }).parse(request.query);
    const sessionId = verifyTicket(ticket, config.SESSION_SECRET);
    if (!sessionId) return reject('This link has expired. Reload the page.');

    // Opening the interview in a second tab takes it over from the first.
    connections.get(sessionId)?.();
    const takeOver = () => {
      runner?.dispose();
      reject('This interview is now open in another tab.');
    };
    connections.set(sessionId, takeOver);

    let alive = true;
    socket.on('pong', () => (alive = true));
    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 25_000);
    socket.on('close', () => {
      clearInterval(heartbeat);
      runner?.dispose();
      if (connections.get(sessionId) === takeOver) connections.delete(sessionId);
    });

    await store.claim(`live:${sessionId}`);
    const opened = await InterviewRunner.open({ db, llm, store, log: request.log, onCompleted }, sessionId, send);
    if (!opened) return reject('This interview has already ended.');
    if (socket.readyState !== socket.OPEN) return;
    runner = opened;
    runner.start();
    for (const message of early) runner.handle(message);
  });
}
