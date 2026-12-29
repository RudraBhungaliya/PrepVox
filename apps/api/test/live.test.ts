import { randomUUID } from 'node:crypto';
import type { Progress, ReportState, ServerMessage, SessionDto } from '@prepvox/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../src/app';
import type { Llm } from '../src/llm';
import { createDeepgram } from '../src/voice';
import { signedInResume, testApp } from './helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
afterEach(() => ctx.app.close());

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

  it('closes a session that was abandoned', async () => {
    const { session, get } = await setup();
    const startedAt = new Date(Date.now() - 3_600_000);
    await ctx.db.interviewSession.update({ where: { id: session.id }, data: { status: 'LIVE', startedAt } });
    expect(await get()).toMatchObject({ status: 'COMPLETED', durationSec: 660 });
  });
});

describe('voice routes', () => {
  it('mints tokens and proxies speech without exposing the key', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (url) =>
      String(url).endsWith('/auth/grant')
        ? Response.json({ access_token: 'jwt', expires_in: 30 })
        : new Response('mp3', { headers: { 'content-type': 'audio/mpeg' } }),
    );
    const voice = createDeepgram({ DEEPGRAM_API_KEY: 'secret', DEEPGRAM_TTS_MODEL: 'aura-2-thalia-en' }, fetchFn);
    const { session, post } = await setup({ voice });
    expect((await post(`/sessions/${session.id}/voice/token`)).json()).toEqual({ token: 'jwt', expiresInSec: 30 });
    const audio = await post(`/sessions/${session.id}/voice/speak`, { text: 'Hello' });
    expect([audio.headers['content-type'], audio.body]).toEqual(['audio/mpeg', 'mp3']);
  });
  it('says so when no provider is configured', async () => {
    const { session, post } = await setup();
    expect((await post(`/sessions/${session.id}/voice/token`)).json().error.code).toBe('VOICE_NOT_CONFIGURED');
  });
});
