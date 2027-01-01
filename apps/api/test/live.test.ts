import { randomUUID } from 'node:crypto';
import type { Progress, ReportState, ServerMessage, SessionDto } from '@prepvox/shared';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../src/app';
import { ReportService } from '../src/evaluation/evaluate';
import { createMemoryStore } from '../src/interview/store';
import { sweep } from '../src/interview/sweep';
import type { Llm } from '../src/llm';
import { allowedOrigin } from '../src/routes/sessions';
import { createDeepgram } from '../src/voice';
import { signedInResume, testApp } from './helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
afterEach(() => ctx?.app.close());

async function setup(overrides: Partial<Deps> = {}) {
  ctx = await testApp(overrides);
  const { app } = ctx;
  const { resume, cookies } = await signedInResume(app);
  const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, cookies, payload });
  const config = { targetRole: 'Backend Engineer', roundType: 'MIXED', difficulty: 'MID', durationMin: 10 };
  const blueprint = (await post(`/resumes/${resume.id}/blueprints`, config)).json();
  const session: SessionDto = (await post(`/blueprints/${blueprint.id}/sessions`)).json();
  const get = async (): Promise<SessionDto> => (await app.inject({ url: `/sessions/${session.id}`, cookies })).json();
  const report = async () =>
    vi.waitFor(async () => {
      const state: ReportState = (await app.inject({ url: `/sessions/${session.id}/report`, cookies })).json();
      expect(state.state).not.toBe('pending');
      return state;
    });
  const connect = async () => {
    const { ticket } = (await post(`/sessions/${session.id}/ticket`)).json();
    return open(ticket);
  };
  const open = async (ticket: string, headers = {}) => {
    const messages: ServerMessage[] = [];
    const socket = await app.injectWS(`/live?ticket=${ticket}`, { headers }, {
      onInit: (ws) => ws.on('message', (raw: Buffer) => messages.push(JSON.parse(raw.toString()))),
    });
    const until = (check: (m: ServerMessage) => boolean, count = 1) =>
      vi.waitFor(() => {
        const found = messages.filter(check);
        expect(found.length).toBeGreaterThanOrEqual(count);
        return found[count - 1]!;
      }, 4000);
    const say = (text: string, id: string = randomUUID()) =>
      socket.send(JSON.stringify({ type: 'candidate_turn', id, text, audioMeta: { durationMs: 4000, provider: 'browser' } }));
    return { socket, messages, until, say };
  };
  return { session, post, get, report, connect, open, cookies };
}
const isTurn = (m: ServerMessage) => m.type === 'turn';

describe('live interview', () => {
  it('opens with the candidate’s name, follows up, then completes', async () => {
    const { session, get, connect, post, report, cookies } = await setup();
    const live = await connect();
    expect(await live.until(isTurn)).toMatchObject({ turn: { content: expect.stringMatching(/^Hi Asha.*Backend Engineer/) } });
    expect((await get()).status).toBe('LIVE');
    live.say('It was faster.');
    expect(await live.until(isTurn, 2)).toMatchObject({ turn: { questionNodeId: 'q1' }, final: false });
    live.socket.send(JSON.stringify({ type: 'end' }));
    await live.until((m) => m.type === 'ended');
    const done = await get();
    expect(done).toMatchObject({ status: 'COMPLETED', durationSec: expect.any(Number) });
    expect(done.transcript.map((t) => t.role)).toEqual(['INTERVIEWER', 'CANDIDATE', 'INTERVIEWER']);
    expect(done.transcript[1]!.audioMeta).toEqual({ durationMs: 4000, provider: 'browser' });
    expect((await post(`/sessions/${session.id}/ticket`)).statusCode).toBe(409);

    const result = await report();
    if (result.state !== 'ready') throw new Error('expected a report');
    expect(result.report).toMatchObject({ engine: 'rules', perQuestionFeedback: [{ questionNodeId: 'q1' }] });
    const drill = await post(`/sessions/${session.id}/drills`, { questionNodeId: result.report.retryDrills[0]!.questionNodeId });
    expect(drill.json()).toMatchObject({ parentSessionId: session.id, status: 'CREATED', blueprint: { isDrill: true, durationMin: 5 } });
    expect(drill.json().blueprint.graph.nodes).toHaveLength(1);

    const progress: Progress = (await ctx.app.inject({ url: '/progress', cookies })).json();
    expect(progress.interviews).toMatchObject([{ sessionId: session.id, overallScore: result.report.overallScore }]);
    expect(progress.claims).toMatchObject([{ questionNodeId: 'q1', scores: [result.report.perQuestionFeedback[0]!.score] }]);
    const practice = await post('/progress/practice');
    expect(practice.statusCode).toBe(201);
    expect(practice.json()).toMatchObject({ status: 'CREATED', blueprint: { isDrill: true, durationMin: 10, graph: { nodes: [{ id: 'p1', sourceClaim: progress.claims[0]!.claim }] } } });
    const stranger = await signedInResume(ctx.app);
    const refused = await ctx.app.inject({ method: 'POST', url: '/progress/practice', cookies: stranger.cookies, payload: {} });
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, 'NOTHING_WEAK']);
    expect(progress.areas).toHaveLength(1);
    expect(progress.skills).toMatchObject({ pacingScore: result.report.pacingScore });
    expect((await ctx.app.inject({ url: '/progress' })).json()).toEqual({ interviews: [], areas: [], skills: null, claims: [] });
  });

  it('reports nothing to score when the candidate never answered', async () => {
    const { connect, post, report, session } = await setup();
    await (await connect()).until(isTurn);
    expect((await post(`/sessions/${session.id}/end`)).json().status).toBe('COMPLETED');
    expect(await report()).toEqual({ state: 'no_answers' });
  });

  it('writes a rule-based report again once a model is available', async () => {
    let online = false;
    const generate = async ({ name }: { name: string }) => {
      if (!online) throw new Error('out of quota');
      if (name === 'review_summary') return { strengths: ['Model strength.'], weakAreas: [] };
      return { technicalDepth: 90, clarity: 90, resumeConsistency: 90, answerSummary: 'You said it was faster.', quotes: [], wentWell: [], missing: [], strongerAnswer: ['Open with the baseline.'] };
    };
    const { connect, post, report, session } = await setup({ llm: { generate, async *stream() {} } as unknown as Llm });
    const rescore = () => post(`/sessions/${session.id}/report/rescore`);
    const live = await connect();
    await live.until(isTurn);
    live.say('It was faster.');
    await live.until(isTurn, 2);
    expect((await rescore()).statusCode).toBe(409);
    await post(`/sessions/${session.id}/end`);
    expect(await report()).toMatchObject({ state: 'ready', report: { engine: 'rules' } });

    const stranger = await signedInResume(ctx.app);
    const refused = await ctx.app.inject({ method: 'POST', url: `/sessions/${session.id}/report/rescore`, cookies: stranger.cookies, payload: {} });
    expect(refused.statusCode).toBe(404);
    // A model that is still failing leaves the candidate with a report, not without one.
    expect((await rescore()).statusCode).toBe(202);
    expect(await report()).toMatchObject({ state: 'ready', report: { engine: 'rules' } });
    online = true;
    expect((await rescore()).statusCode).toBe(202);
    expect(await report()).toMatchObject({ state: 'ready', report: { engine: 'llm', strengths: ['Model strength.'] } });
    expect((await rescore()).statusCode).toBe(409);
  });

  it('keeps a rule-based report when no model is configured', async () => {
    const { post, session } = await setup();
    const res = await post(`/sessions/${session.id}/report/rescore`);
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'LLM_NOT_CONFIGURED']);
  });

  it('resumes after a dropped connection without duplicating a resent answer', async () => {
    const { get, connect } = await setup();
    const first = await connect();
    await first.until(isTurn);
    const id = randomUUID();
    first.say('It was faster.', id);
    await first.until(isTurn, 2);
    first.socket.terminate();
    const second = await connect();
    expect(await second.until((m) => m.type === 'ready')).toMatchObject({ transcript: { length: 3 } });
    second.say('It was faster.', id);
    second.say('We used some keys.');
    await second.until(isTurn);
    expect((await get()).transcript.filter((t) => t.role === 'CANDIDATE')).toHaveLength(2);
  });

  it('answers once when the connection drops while the interviewer is thinking', async () => {
    const llm = {
      generate: () => Promise.reject(new Error('rules only')),
      async *stream() {
        await new Promise((resolve) => setTimeout(resolve, 300));
        yield 'What did you measure?';
      },
    } as unknown as Llm;
    const { get, connect } = await setup({ llm });
    const first = await connect();
    await first.until(isTurn);
    first.say('It was faster.');
    await first.until((m) => m.type === 'thinking');
    first.socket.terminate();
    const second = await connect();
    await second.until(isTurn);
    // Long enough for the first connection's reply to have finished too.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect((await get()).transcript.map((t) => t.role)).toEqual(['INTERVIEWER', 'CANDIDATE', 'INTERVIEWER']);
  });

  it('streams model wording and finishes a reply the model cut short', async () => {
    const llm = {
      generate: () => Promise.reject(new Error('rules only')),
      async *stream() {
        yield 'You said it was **faster**.';
        throw new Error('connection lost');
      },
    } as unknown as Llm;
    const { connect } = await setup({ llm });
    const live = await connect();
    await live.until(isTurn);
    live.say('It was faster.');
    const reply = await live.until(isTurn, 2);
    if (reply.type !== 'turn') throw new Error('expected a turn');
    expect(reply.turn.content).toMatch(/^You said it was faster\. .+\?$/);
    const streamed = live.messages.flatMap((m) => (m.type === 'interviewer_delta' ? [m.text] : [])).join('');
    expect(streamed).toBe(reply.turn.content);
  });

  it('refuses bad tickets and other origins', async () => {
    const { open, post, session } = await setup();
    const denied = (m: ServerMessage) => m.type === 'error' && !m.recoverable;
    await (await open('nope')).until(denied);
    const { ticket } = (await post(`/sessions/${session.id}/ticket`)).json();
    await (await open(ticket, { origin: 'https://evil.example' })).until(denied);
  });

  it('deletes an interview for its owner only, and not while it is open', async () => {
    const { session, post, connect, cookies } = await setup();
    const remove = async (id: string, as = cookies) => (await ctx.app.inject({ method: 'DELETE', url: `/sessions/${id}`, cookies: as })).statusCode;
    const live = await connect();
    await live.until(isTurn);
    expect(await remove(session.id)).toBe(409);
    await post(`/sessions/${session.id}/end`);
    const drill: SessionDto = (await post(`/sessions/${session.id}/drills`, { questionNodeId: 'q1' })).json();
    const stranger = await signedInResume(ctx.app);
    expect(await remove(session.id, stranger.cookies)).toBe(404);
    expect(await remove(session.id)).toBe(204);
    expect(await ctx.db.transcriptTurn.count({ where: { sessionId: session.id } })).toBe(0);
    // Its drill and its questions outlive it.
    expect(await ctx.db.interviewSession.findUnique({ where: { id: drill.id } })).toMatchObject({ parentSessionId: null });
    expect(await ctx.db.interviewBlueprint.count({ where: { id: session.blueprint.id } })).toBe(1);
    expect(await remove(drill.id)).toBe(204);
    expect(await ctx.db.interviewBlueprint.count({ where: { id: drill.blueprint.id } })).toBe(0);
  });

  it('lists interviews a page at a time', async () => {
    const { session, cookies } = await setup();
    // All at the same moment, which the order still has to settle.
    const createdAt = new Date();
    await ctx.db.interviewSession.createMany({ data: Array.from({ length: 60 }, () => ({ blueprintId: session.blueprint.id, createdAt })) });
    const page = async (after?: string) => (await ctx.app.inject({ url: `/sessions${after ? `?after=${after}` : ''}`, cookies })).json() as { id: string }[];
    const first = await page();
    const second = await page(first.at(-1)!.id);
    expect([first.length, second.length]).toEqual([50, 11]);
    expect(new Set([...first, ...second].map((s) => s.id)).size).toBe(61);
  });

  it('closes a session that was abandoned', async () => {
    const { session, get } = await setup();
    const startedAt = new Date(Date.now() - 3_600_000);
    await ctx.db.interviewSession.update({ where: { id: session.id }, data: { status: 'LIVE', startedAt } });
    expect(await get()).toMatchObject({ status: 'COMPLETED', durationSec: 660 });
  });
});

describe('sweep', () => {
  it('closes abandoned interviews and writes missing reports, leaving ones in progress alone', async () => {
    const { session, connect } = await setup();
    const live = await connect();
    await live.until(isTurn);
    live.say('It was faster.');
    await live.until(isTurn, 2);
    const reports = new ReportService(ctx.db, null, ctx.app.log, createMemoryStore());
    const run = async () => {
      await sweep({ db: ctx.db, store: createMemoryStore() }, reports);
      await reports.drain();
      return ctx.db.interviewSession.findUniqueOrThrow({ where: { id: session.id }, include: { report: true } });
    };
    expect(await run()).toMatchObject({ status: 'LIVE', report: null });
    live.socket.terminate();
    await ctx.db.interviewSession.update({ where: { id: session.id }, data: { startedAt: new Date(Date.now() - 3_600_000) } });
    // Swept again as after a restart: the first pass closes it, and either pass may write the report.
    await run();
    expect(await run()).toMatchObject({ status: 'COMPLETED', report: { sessionId: session.id } });
  });
});

describe('voice routes', () => {
  /** Stands in for the speech service: echoes back how many bytes it was sent. */
  async function speechService() {
    const service = Fastify();
    await service.register(websocket);
    const seen = { url: '', protocols: '', texts: [] as string[], drop: () => {} };
    service.get('/v1/listen', { websocket: true }, (socket, request) => {
      seen.url = request.url;
      seen.protocols = String(request.headers['sec-websocket-protocol']);
      seen.drop = () => socket.close();
      socket.on('message', (data: Buffer, isBinary: boolean) => {
        if (!isBinary) return seen.texts.push(data.toString());
        socket.send(JSON.stringify({ type: 'Results', is_final: true, channel: { alternatives: [{ transcript: `${data.length} bytes` }] } }));
      });
    });
    const address = await service.listen({ port: 0, host: '127.0.0.1' });
    const voice = createDeepgram(
      { DEEPGRAM_API_KEY: 'secret', DEEPGRAM_TTS_MODEL: 'aura-2-thalia-en' },
      async () => new Response('mp3', { headers: { 'content-type': 'audio/mpeg' } }),
      (url, protocols) => new WebSocket(url.replace('wss://api.deepgram.com', address.replace('http', 'ws')), protocols),
    );
    return { service, seen, voice };
  }

  it('passes audio to the speech service and transcripts back, without exposing the key', async () => {
    const { service, seen, voice } = await speechService();
    try {
      const { session, post } = await setup({ voice });
      const { ticket } = (await post(`/sessions/${session.id}/ticket`)).json();
      const got: string[] = [];
      let closed = 0;
      const socket = await ctx.app.injectWS(`/listen?ticket=${ticket}&sampleRate=48000`, {}, {
        onInit: (ws) => {
          ws.on('message', (raw: Buffer) => got.push(raw.toString()));
          ws.on('close', (code: number) => (closed = code));
        },
      });
      await vi.waitFor(() => expect(got).toEqual(['{"type":"Ready"}']));
      expect(seen.protocols).toContain('secret');
      expect(seen.url).toContain('sample_rate=48000');
      const terms = new URL(seen.url, 'http://x').searchParams.getAll('keyterm');
      expect(terms).toEqual(expect.arrayContaining(['Redis', 'Kafka', 'PostgreSQL', 'Postgres', 'AWS', 'Finlytics']));
      expect(new Set(terms).size).toBe(terms.length);
      socket.send(Buffer.alloc(320));
      socket.send('{"type":"Configure"}');
      await vi.waitFor(() => expect(got[1]).toContain('320 bytes'));
      expect(got.join()).not.toContain('secret');
      expect(seen.texts).toEqual([]);
      seen.drop();
      await vi.waitFor(() => expect(closed).toBe(1011));
    } finally {
      await service.close();
    }
  });
  it('turns away listeners without a valid ticket, or after the interview', async () => {
    const { service, seen, voice } = await speechService();
    try {
      const { session, post } = await setup({ voice });
      const { ticket } = (await post(`/sessions/${session.id}/ticket`)).json();
      const closeCode = async (query: string) => {
        let code = 0;
        await ctx.app.injectWS(`/listen?${query}`, {}, { onInit: (ws) => ws.on('close', (c: number) => (code = c)) });
        return vi.waitFor(() => (expect(code).not.toBe(0), code));
      };
      expect(await closeCode('ticket=forged.1.x&sampleRate=48000')).toBe(1008);
      expect(await closeCode(`ticket=${ticket}&sampleRate=1`)).toBe(1008);
      await ctx.db.interviewSession.update({ where: { id: session.id }, data: { status: 'COMPLETED', endedAt: new Date() } });
      expect(await closeCode(`ticket=${ticket}&sampleRate=48000`)).toBe(1008);
      expect(seen.url).toBe('');
    } finally {
      await service.close();
    }
  });
  it('proxies the interviewer’s voice', async () => {
    const { service, voice } = await speechService();
    const { session, post } = await setup({ voice });
    const audio = await post(`/sessions/${session.id}/voice/speak`, { text: 'Hello' });
    expect([audio.headers['content-type'], audio.body]).toEqual(['audio/mpeg', 'mp3']);
    await service.close();
  });
  it('says so when no provider is configured', async () => {
    const { session, post } = await setup();
    expect((await post(`/sessions/${session.id}/voice/speak`, { text: 'Hello' })).json().error.code).toBe('VOICE_NOT_CONFIGURED');
  });
});

it('trusts other local ports only in development', () => {
  const WEB_ORIGIN = 'https://prepvox.example';
  const dev = (origin: string) => allowedOrigin({ NODE_ENV: 'development', WEB_ORIGIN }, origin);
  expect([dev('http://localhost:3001'), dev(WEB_ORIGIN)]).toEqual([true, true]);
  expect([dev('http://localhost.evil.com:80'), dev('https://evil.com')]).toEqual([false, false]);
  expect(allowedOrigin({ NODE_ENV: 'production', WEB_ORIGIN }, 'http://localhost:3001')).toBe(false);
});
