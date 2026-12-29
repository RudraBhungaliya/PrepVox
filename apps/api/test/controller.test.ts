import type { QuestionNode, TranscriptTurn } from '@prepvox/shared';
import { describe, expect, it } from 'vitest';
import { analyzeAnswer, intentOf } from '../src/interview/analyze';
import { decideMove } from '../src/interview/controller';
import { mintTicket, verifyTicket } from '../src/interview/ticket';

const node = (id: string): QuestionNode => ({
  id,
  topic: 'Caching',
  kind: 'technical',
  sourceClaim: 'Cut checkout latency by adding a Redis cache',
  primaryQuestion: `How did the Redis cache work in ${id}?`,
  followUpTriggers: { whenVague: [`Which keys in ${id}?`, `How long was the TTL in ${id}?`], whenStrong: [`What about a stampede in ${id}?`] },
  rubricCriteria: ['Explains invalidation', 'Names a trade-off'],
});
const nodes = [node('q1'), node('q2')];
const STRONG =
  'We chose a read-through Redis cache instead of materialized views because writes were rare and the checkout page was read constantly. We measured p95 at 900 ms before and 210 ms after. The trade-off was staleness, so we deleted the key on every price update, and if Redis failed we fell back to Postgres with a 50 ms timeout.';

type Turn = Pick<TranscriptTurn, 'role' | 'content' | 'questionNodeId'>;
const ask = (id: string, content = `How did the Redis cache work in ${id}?`): Turn => ({ role: 'INTERVIEWER', content, questionNodeId: id });
const answer = (content: string, id = 'q1'): Turn => ({ role: 'CANDIDATE', content, questionNodeId: id });
const move = (turns: Turn[], remainingMs = 600_000) => decideMove({ nodes, turns, remainingMs, candidateName: 'Asha Rao' });

describe('decideMove', () => {
  it.each([
    ['a thin answer', 'We used Redis and it was faster.', 'PROBE_VAGUE'],
    ['an unexplained buzzword', 'We made the whole thing scalable and it worked really well for everyone in the company, so checkout was much nicer.', 'PROBE_BUZZWORD'],
    ['a detailed answer', STRONG, 'PROBE_STRONG'],
    ['an off-topic answer', 'My favourite food is probably pizza although lately I have been enjoying sushi with friends on weekends near the beach.', 'REDIRECT'],
    ['a request to repeat', 'Sorry, could you repeat that?', 'REPEAT'],
    ['asking what was meant', 'What do you mean by work?', 'CLARIFY'],
    ['asking for a hint', 'Hmm, can I get a hint please?', 'HINT'],
    ['needing time', 'Okay, give me a moment to think.', 'WAIT'],
    ['not knowing', "I don't remember, honestly.", 'NEXT_QUESTION'],
    ['asking to stop', 'Please end the interview', 'WRAP_UP'],
  ])('responds to %s', (_name, text, action) => {
    expect(move([ask('q1'), answer(text)]).action).toBe(action);
  });

  it('does not repeat a follow-up, then moves on after two', () => {
    const turns = [ask('q1'), answer('It was faster.'), ask('q1', 'More detail. Which keys in q1?'), answer('Some keys.')];
    expect(move(turns).fallback).toContain('How long was the TTL');
    turns.push(ask('q1', 'How long was the TTL in q1?'), answer('Not long.'));
    expect(move(turns)).toMatchObject({ action: 'NEXT_QUESTION', node: { id: 'q2' } });
  });
  it('goes three levels into a project, but asks one follow-up on fundamentals', () => {
    const project: QuestionNode = { ...node('q1'), kind: 'project_deep_dive', followUpTriggers: { whenVague: ['V?'], whenStrong: ['One?', 'Two?', 'Three?', 'Four?'] } };
    const play = (first: QuestionNode) => {
      const turns = [ask('q1'), answer(STRONG)];
      const said: string[] = [];
      for (let i = 0; i < 6; i++) {
        const next = decideMove({ nodes: [first, node('q2')], turns, remainingMs: 1_200_000, candidateName: '' });
        if (next.action === 'NEXT_QUESTION') return said;
        said.push(next.fallback);
        turns.push(ask('q1', next.fallback), answer(STRONG));
      }
      return said;
    };
    expect(play(project).map((t) => t.split(' ').at(-1))).toEqual(['One?', 'Two?', 'Three?']);
    expect(play({ ...node('q1'), kind: 'fundamentals' })).toHaveLength(1);
  });
  it('repeats the follow-up that was asked, not the first question', () => {
    const turns = [ask('q1'), answer('It was faster.'), ask('q1', 'More detail. Did Node.js set the TTL?'), answer('Say that again?')];
    expect(move(turns).fallback).toBe('Of course. Did Node.js set the TTL?');
  });
  it('does not spend follow-ups on requests, and stops giving hints after two', () => {
    const turns = [ask('q1'), answer('Can I have a hint?'), ask('q1', 'Hint. Which keys in q1?'), answer('Let me think.'), ask('q1', 'Take your time.'), answer('It was faster.')];
    expect(move(turns)).toMatchObject({ action: 'PROBE_VAGUE', fallback: expect.stringContaining('How long was the TTL') });
    turns.push(ask('q1', 'How long was the TTL in q1?'), answer('Another hint?'), ask('q1', 'Hint two?'), answer('Any other hint, please? Another hint?'));
    expect(move(turns).fallback).toContain('no more hints');
  });
  it('stops digging when time is short, and wraps up when it is gone', () => {
    expect(move([ask('q1'), answer(STRONG)], 120_000).action).toBe('NEXT_QUESTION');
    expect(move([ask('q1'), answer(STRONG)], 20_000)).toMatchObject({ action: 'WRAP_UP', fallback: expect.stringContaining('Asha') });
  });
  it('wraps up after the last question', () => {
    expect(move([ask('q2'), answer('skip this one', 'q2')]).action).toBe('WRAP_UP');
  });
});

it('does not call an answer about teamwork off-topic', () => {
  const text = 'We basically rotated who led the whiteboard sessions and kept the vibe pretty open so folks felt comfortable just jumping in.';
  expect(analyzeAnswer(text, { ...nodes[0]!, kind: 'experience' }).offTopic).toBe(false);
});

it('does not mistake a long answer for a command', () => {
  const text = `${STRONG} We decided to skip the queue entirely and move on.`;
  expect(analyzeAnswer(text, nodes[0]!).intent).toBe('answer');
});

it.each([
  'It dropped to one second.',
  'It took just a second to load.',
  'Let me think. We used Redis with a short TTL.',
  'Let me clarify, the cache was only for prices.',
  'We left index hints in the query.',
])('treats "%s" as an answer', (text) => {
  expect(intentOf(text)).toBe('answer');
});

describe('tickets', () => {
  it('accepts a fresh ticket only, for its own session', () => {
    const ticket = mintTicket('abc', 'secret', 1000);
    expect(verifyTicket(ticket, 'secret', 2000)).toBe('abc');
    expect(verifyTicket(ticket, 'secret', 62_000)).toBeNull();
    expect(verifyTicket(ticket, 'other', 2000)).toBeNull();
    expect(verifyTicket(ticket.replace('abc', 'abd'), 'secret', 2000)).toBeNull();
    expect(verifyTicket('', 'secret')).toBeNull();
  });
});
