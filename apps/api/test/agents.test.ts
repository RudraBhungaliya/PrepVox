import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { listClaims, type BlueprintConfig, type QuestionNode, type TranscriptTurn } from '@prepvox/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { planQuestions } from '../src/agents/question-graph';
import { reviewInterview, wasSaid } from '../src/agents/review-graph';
import { buildGraphWithRules } from '../src/blueprint/rules';
import { groupAnswers } from '../src/evaluation/evaluate';
import { createLlm } from '../src/llm';
import { parseResumeWithRules } from '../src/resume/rules';
import { RESUME } from './helpers';

type Call = { name: string; user: string };
let stop: (() => void) | undefined;
afterEach(() => stop?.());

/** A real HTTP server speaking the OpenAI format, so the whole client path is exercised. */
async function modelServer(answer: (call: Call, nth: number) => unknown) {
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { messages, response_format } = JSON.parse(body);
    const call = { name: response_format.json_schema.name, user: messages[1].content };
    calls.push(call);
    const reply = answer(call, calls.filter((c) => c.name === call.name).length);
    if (reply === null) return res.writeHead(500).end('{}');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  stop = () => server.close();
  const llm = createLlm({
    LLM_API_KEY: 'k',
    LLM_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    LLM_MODEL: 'm',
    LLM_LIVE_MODEL: 'm',
    LLM_REASONING_EFFORT: undefined,
  })!;
  return { llm, calls };
}

const profile = parseResumeWithRules(RESUME);
const claims = listClaims(profile).map((c) => c.text);
const config: BlueprintConfig = { targetRole: 'Backend Engineer', roundType: 'MIXED', difficulty: 'MID', durationMin: 10 };
const good = buildGraphWithRules(profile, { ...config, durationMin: 20 });
const log = { warn: () => {} };

describe('planQuestions', () => {
  it('replaces invented and rejected questions, telling the model why', async () => {
    const { llm, calls } = await modelServer(({ name }, nth) => {
      if (name === 'critique') return { verdicts: nth === 1 ? [{ id: 'd0-2', keep: false, problem: 'Could be asked of anyone' }] : [] };
      return { nodes: nth === 1 ? [good[0], good[1], good[2], { ...good[3], sourceClaim: 'Ran a team of 90 at Google' }] : [good[3], good[4]] };
    });
    const planned = await planQuestions({ profile, config, claims, job: null }, llm, log);
    expect(planned.map((n) => n.sourceClaim)).toEqual([0, 2, 3, 4].map((i) => good[i]!.sourceClaim));
    expect(calls.map((c) => c.name)).toEqual(['question_graph', 'critique', 'question_graph', 'critique']);
    expect(calls[2]!.user).toMatch(/Ran a team of 90[^]*Could be asked of anyone/);
  });
  it('keeps grounded questions when the critic is down, and stops after two drafts', async () => {
    const { llm, calls } = await modelServer(({ name }) => (name === 'critique' ? null : { nodes: [good[0]] }));
    expect(await planQuestions({ profile, config, claims, job: null }, llm, log)).toHaveLength(1);
    expect(calls.filter((c) => c.name === 'question_graph')).toHaveLength(2);
  });
  it('returns nothing when the model is down', async () => {
    const { llm } = await modelServer(() => null);
    expect(await planQuestions({ profile, config, claims, job: null }, llm, log)).toEqual([]);
  });
});

describe('reviewInterview', () => {
  const nodes: QuestionNode[] = good.slice(0, 3);
  const turns = nodes.map((n, i): TranscriptTurn => ({
    id: `t${i}`, role: 'CANDIDATE', content: `Answer ${i}: we chose Kafka because replay mattered.`, questionNodeId: n.id, timestampMs: i, audioMeta: null,
  }));
  const input = { targetRole: 'Backend Engineer', difficulty: 'MID' as const, answered: groupAnswers(nodes, turns) };
  const review = {
    technicalDepth: 80, clarity: 60, resumeConsistency: 70, answerSummary: 'You explained Kafka.',
    quotes: ['because replay mattered', 'we saved a million dollars'], wentWell: ['Reason'], missing: ['Cost'], strongerAnswer: ['Start with the baseline.'],
  };

  it('reviews every answer, keeps order, and drops quotes nobody said', async () => {
    const { llm, calls } = await modelServer(({ name }) => (name === 'review_summary' ? { strengths: ['S'], weakAreas: ['W'] } : review));
    const { draft, engine } = await reviewInterview(input, llm, log);
    expect(engine).toBe('llm');
    expect(draft).toMatchObject({ technicalDepthScore: 80, clarityScore: 60, resumeConsistencyScore: 70, strengths: ['S'], weakAreas: ['W'] });
    expect(draft.perQuestionFeedback.map((f) => f.questionNodeId)).toEqual(nodes.map((n) => n.id));
    expect(draft.perQuestionFeedback[0]).toMatchObject({ score: 72, quotes: ['because replay mattered'] });
    expect(calls).toHaveLength(4);
  });
  it('uses rules only for the answer whose review failed', async () => {
    const { llm } = await modelServer(({ name, user }) => (name === 'review_summary' || user.includes('Answer 1') ? null : review));
    const { draft, engine } = await reviewInterview(input, llm, log);
    expect(engine).toBe('llm');
    expect(draft.perQuestionFeedback.map((f) => f.score === 72)).toEqual([true, false, true]);
    expect(draft.strengths.length).toBeGreaterThan(0);
  });
  it('is honest when no review succeeded', async () => {
    const { llm } = await modelServer(() => null);
    expect((await reviewInterview(input, llm, log)).engine).toBe('rules');
  });
});

it('compares quotes by words, ignoring case and punctuation', () => {
  expect(wasSaid('We chose Kafka, because', 'well we chose kafka because of replay')).toBe(true);
  expect(wasSaid('cat', 'concatenate')).toBe(false);
});
