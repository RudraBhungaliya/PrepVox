import type { QuestionFeedback, QuestionKind, QuestionNode } from '@prepvox/shared';
import { expect, it } from 'vitest';
import { averageByKind, averageSkills, trackClaims } from '../src/progress';

const node = (id: string, sourceClaim: string, kind: QuestionKind = 'technical', topic = 'T') => ({ id, sourceClaim, topic, kind }) as QuestionNode;
const scored = (questionNodeId: string, score: number, missing: string[] = []) => ({ questionNodeId, score, wentWell: ['Clear'], missing }) as unknown as QuestionFeedback;

it('follows a resume line across interviews and puts the weakest first', () => {
  const claims = trackClaims([
    { sessionId: 's1', nodes: [node('q1', 'Redis'), node('q2', 'Kafka')], feedback: [scored('q1', 30, ['Old advice']), scored('q2', 60, ['Say why'])] },
    { sessionId: 's2', nodes: [node('q4', 'Redis')], feedback: [scored('q4', 75), scored('gone', 1)] },
  ]);
  expect(claims).toMatchObject([
    { claim: 'Kafka', scores: [60], sessionId: 's1', questionNodeId: 'q2', advice: 'Say why' },
    { claim: 'Redis', scores: [30, 75], sessionId: 's2', questionNodeId: 'q4', praise: 'Clear', advice: null },
  ]);
});

it('keeps the fundamentals of different technologies apart', () => {
  const line = 'Languages: Go, Python';
  const nodes = [node('q1', line, 'fundamentals', 'Go fundamentals'), node('q2', line, 'fundamentals', 'Python fundamentals')];
  const claims = trackClaims([{ sessionId: 's1', nodes, feedback: [scored('q1', 80), scored('q2', 41)] }]);
  expect(claims.map((c) => c.topic)).toEqual(['Python fundamentals', 'Go fundamentals']);
  expect(averageByKind(claims)).toEqual([{ kind: 'fundamentals', average: 61, topics: 2 }]);
});

it('averages report scores, and has none before the first interview', () => {
  const report = (n: number) => ({ technicalDepthScore: n, resumeConsistencyScore: n, clarityScore: 50, pacingScore: 0 });
  expect(averageSkills([report(40), report(61)])).toEqual({ technicalDepthScore: 51, resumeConsistencyScore: 51, clarityScore: 50, pacingScore: 0 });
  expect(averageSkills([])).toBeNull();
});
