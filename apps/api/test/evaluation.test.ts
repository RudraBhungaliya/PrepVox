import { reportToMarkdown, type BlueprintDto, type EvaluationReport, type QuestionNode, type TranscriptTurn } from '@prepvox/shared';
import { describe, expect, it } from 'vitest';
import { groupAnswers, pickDrills } from '../src/evaluation/evaluate';
import { evaluateWithRules, pacingScore } from '../src/evaluation/rules';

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
    expect(perQuestionFeedback[0]!.score).toBeLessThanOrEqual(50);
    expect(perQuestionFeedback[0]!.missing[0]).toMatch(/did not mention/);
  });
  it('does not score requests for hints or time as answers', () => {
    const turns = [said('q1', 'Can I have a hint?'), said('q1', 'Give me a moment.'), said('q2', 'Could you repeat that?'), said('q1', 'We used Redis.')];
    expect(groupAnswers([node('q1'), node('q2')], turns).map((a) => [a.node.id, a.answer])).toEqual([['q1', 'We used Redis.']]);
  });
  it('judges what was said before a skip, and still counts a question that was only skipped', () => {
    const turns = [said('q1', 'We used Redis.'), said('q1', 'Skip this one please.'), said('q2', 'Skip this one please.'), said('q3', 'Please end the interview.')];
    expect(groupAnswers(nodes, turns).map((a) => [a.node.id, a.answer])).toEqual([['q1', 'We used Redis.'], ['q2', 'Skip this one please.']]);
  });
  it('scores fundamentals on the facts the answer covers', () => {
    const basics: QuestionNode = {
      ...node('q1'), kind: 'fundamentals', topic: 'React fundamentals', sourceClaim: 'Frontend: React',
      rubricCriteria: ['State changes, parent renders and context changes trigger a render', 'Rendering is separate from changing the DOM'],
    };
    const score = (text: string) => evaluateWithRules(groupAnswers([basics], [said('q1', text)])).perQuestionFeedback[0]!;
    const right = score('A component renders again when its state changes, when the parent renders, or when a context it reads changes. Rendering only computes the output, and React then changes the DOM separately if something is different.');
    const wrong = score('React is a very popular library made by Facebook and I have used it in many of my projects because it is fast and easy to learn.');
    expect(right.score).toBeGreaterThanOrEqual(70);
    expect(wrong.score).toBeLessThan(45);
    expect(wrong.missing).toHaveLength(2);
  });
  it('suggests drills for weak answers only', () => {
    expect(pickDrills(draft.perQuestionFeedback, nodes)).toEqual([expect.objectContaining({ questionNodeId: 'q2', topic: 'Topic q2' })]);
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
