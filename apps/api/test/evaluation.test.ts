import { reportToMarkdown, type BlueprintDto, type EvaluationReport, type QuestionNode, type TranscriptTurn } from '@prepvox/shared';
import { describe, expect, it } from 'vitest';
import { evaluate, groupAnswers, pickDrills } from '../src/evaluation/evaluate';
import { evaluateWithRules, pacingScore } from '../src/evaluation/rules';
import type { Llm } from '../src/llm';

const node = (id: string): QuestionNode => ({
  id,
  topic: `Topic ${id}`,
  kind: 'technical',
  sourceClaim: 'Cut checkout p95 latency from 900ms to 210ms by adding a Redis cache',
  primaryQuestion: 'Why was Redis the right choice there?',
  followUpTriggers: { whenVague: ['Which keys?'], whenStrong: ['What about stampedes?'] },
  rubricCriteria: ['Explains invalidation', 'Names a trade-off'],
});
const said = (id: string, content: string, durationMs?: number): TranscriptTurn => ({
  id: `${id}-${content.length}`,
  role: 'CANDIDATE',
  content,
  questionNodeId: id,
  timestampMs: 0,
  audioMeta: durationMs === undefined ? null : { durationMs, provider: 'browser' },
});
const STRONG =
  'When I joined, checkout was slow because every page view hit Postgres. I measured a p95 baseline of 900 ms from our dashboard. I chose a read-through Redis cache instead of materialized views because prices change rarely, and the trade-off was staleness. I deleted keys on each price update. When Redis failed, a 50 ms timeout and fallback to Postgres kept checkout up. As a result latency dropped to 210 ms at p95, compared with the same week a month before.';
const WEAK = 'We used Redis and it was faster.';
const nodes = [node('q1'), node('q2'), node('q3')];
const turns = [said('q1', STRONG), said('q2', WEAK)];
const answered = groupAnswers(nodes, turns);

describe('rule-based evaluation', () => {
  const draft = evaluateWithRules(answered);
  const [strong, weak] = draft.perQuestionFeedback;

  it('skips questions that were never reached', () => {
    expect(draft.perQuestionFeedback.map((f) => f.questionNodeId)).toEqual(['q1', 'q2']);
  });
  it('separates a specific answer from a thin one', () => {
    expect(strong!.score).toBeGreaterThanOrEqual(75);
    expect(weak!.score).toBeLessThan(35);
    expect(weak!.missing.join(' ')).toMatch(/measured/);
  });
  it('does not credit a good answer to a different question', () => {
    const kafka = { ...node('q1'), sourceClaim: 'Designed a Kafka pipeline for 2,000,000 daily events' };
    const { resumeConsistencyScore, perQuestionFeedback } = evaluateWithRules(groupAnswers([kafka], turns));
    expect(resumeConsistencyScore).toBeLessThan(40);
    expect(perQuestionFeedback[0]!.missing[0]).toMatch(/did not mention/);
  });
  it('suggests drills for weak answers only', () => {
    expect(pickDrills(draft.perQuestionFeedback, nodes)).toEqual([expect.objectContaining({ questionNodeId: 'q2', topic: 'Topic q2' })]);
  });
});

describe('model evaluation', () => {
  const input = { profile: { name: '', targetRole: '', skills: [], experiences: [], projects: [], education: [], focusAreas: [] }, targetRole: 'Backend Engineer', difficulty: 'MID' as const, answered };
  it('ignores feedback for unknown questions and fills in any it left out', async () => {
    const rules = evaluateWithRules(answered);
    const own = { ...rules.perQuestionFeedback[0]!, score: 88 };
    const llm = { generate: async () => ({ ...rules, perQuestionFeedback: [{ ...own, questionNodeId: 'q9' }, own] }) } as unknown as Llm;
    const { draft, engine } = await evaluate(input, llm, { warn: () => {} });
    expect(engine).toBe('llm');
    expect(draft.perQuestionFeedback.map((f) => [f.questionNodeId, f.score])).toEqual([['q1', 88], ['q2', rules.perQuestionFeedback[1]!.score]]);
  });
});

describe('pacingScore', () => {
  const words = (n: number) => Array(n).fill('word').join(' ');
  it('prefers a conversational speed', () => {
    const steady = pacingScore([said('q1', words(140), 60_000)]);
    expect(steady).toBeGreaterThan(pacingScore([said('q1', words(140), 30_000)]));
    expect(steady).toBeGreaterThan(pacingScore([said('q1', words(140), 150_000)]));
  });
  it('uses length alone for typed answers', () => {
    expect(pacingScore([said('q1', words(100))])).toBeGreaterThan(pacingScore([said('q1', words(5))]));
  });
});

it('exports a readable Markdown report', () => {
  const draft = evaluateWithRules(answered);
  const report: EvaluationReport = { ...draft, id: 'r', sessionId: 's', overallScore: 62, pacingScore: 70, retryDrills: [], engine: 'rules', createdAt: '2026-01-02T00:00:00Z' };
  const blueprint = { targetRole: 'Backend Engineer', roundType: 'MIXED', difficulty: 'MID', graph: { nodes } } as unknown as BlueprintDto;
  const markdown = reportToMarkdown(report, blueprint);
  expect(markdown).toContain('**Overall: 62/100. Needs focused practice.**');
  expect(markdown).toContain('### 1. Topic q1');
  expect(markdown).not.toMatch(/undefined|\bnull\b/);
});
