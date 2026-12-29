import type { QuestionFeedback, QuestionNode } from '@prepvox/shared';
import { expect, it } from 'vitest';
import { trackClaims } from '../src/progress';

const node = (id: string, sourceClaim: string) => ({ id, sourceClaim, topic: 'T' }) as QuestionNode;
const scored = (questionNodeId: string, score: number) => ({ questionNodeId, score }) as QuestionFeedback;

it('follows a resume line across interviews and puts the weakest first', () => {
  const claims = trackClaims([
    { sessionId: 's1', nodes: [node('q1', 'Redis'), node('q2', 'Kafka')], feedback: [scored('q1', 30), scored('q2', 60)] },
    { sessionId: 's2', nodes: [node('q4', 'Redis')], feedback: [scored('q4', 75), scored('gone', 1)] },
  ]);
  expect(claims).toEqual([
    { claim: 'Kafka', topic: 'T', scores: [60], sessionId: 's1', questionNodeId: 'q2' },
    { claim: 'Redis', topic: 'T', scores: [30, 75], sessionId: 's2', questionNodeId: 'q4' },
  ]);
});
