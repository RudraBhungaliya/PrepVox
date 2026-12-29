import type { ClaimProgress, QuestionFeedback, QuestionNode } from '@prepvox/shared';

export type ScoredSession = { sessionId: string; nodes: QuestionNode[]; feedback: QuestionFeedback[] };

/** Follows each resume line across sessions, given oldest first. Weakest latest score comes first. */
export function trackClaims(sessions: ScoredSession[]): ClaimProgress[] {
  const claims = new Map<string, ClaimProgress>();
  for (const { sessionId, nodes, feedback } of sessions) {
    for (const { questionNodeId, score } of feedback) {
      const node = nodes.find((n) => n.id === questionNodeId);
      if (!node) continue;
      // Many fundamentals questions share one skills line, so they are told apart by topic.
      const key = node.kind === 'fundamentals' ? node.topic : node.sourceClaim;
      const scores = [...(claims.get(key)?.scores ?? []), score];
      claims.set(key, { claim: node.sourceClaim, topic: node.topic, scores, sessionId, questionNodeId });
    }
  }
  return [...claims.values()].sort((a, b) => a.scores.at(-1)! - b.scores.at(-1)!);
}
