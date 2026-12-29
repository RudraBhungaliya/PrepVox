import { QuestionKind, type ClaimProgress, type Progress, type QuestionFeedback, type QuestionNode } from '@prepvox/shared';

export type ScoredSession = { sessionId: string; nodes: QuestionNode[]; feedback: QuestionFeedback[] };

/** Follows each resume line across sessions, given oldest first. Weakest latest score comes first. */
export function trackClaims(sessions: ScoredSession[]): ClaimProgress[] {
  const claims = new Map<string, ClaimProgress>();
  for (const { sessionId, nodes, feedback } of sessions) {
    for (const { questionNodeId, score, wentWell, missing } of feedback) {
      const node = nodes.find((n) => n.id === questionNodeId);
      if (!node) continue;
      // Many fundamentals questions share one skills line, so they are told apart by topic.
      const key = node.kind === 'fundamentals' ? node.topic : node.sourceClaim;
      const scores = [...(claims.get(key)?.scores ?? []), score];
      claims.set(key, {
        claim: node.sourceClaim,
        topic: node.topic,
        kind: node.kind,
        praise: wentWell[0] ?? null,
        advice: missing[0] ?? null,
        scores,
        sessionId,
        questionNodeId,
      });
    }
  }
  return [...claims.values()].sort((a, b) => a.scores.at(-1)! - b.scores.at(-1)!);
}

const mean = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) / values.length);

export function averageByKind(claims: ClaimProgress[]): Progress['areas'] {
  return QuestionKind.options.flatMap((kind) => {
    const latest = claims.filter((c) => c.kind === kind).map((c) => c.scores.at(-1)!);
    return latest.length ? [{ kind, average: mean(latest), topics: latest.length }] : [];
  });
}

type SkillScores = NonNullable<Progress['skills']>;

export function averageSkills(reports: SkillScores[]): Progress['skills'] {
  if (!reports.length) return null;
  const average = (key: keyof SkillScores) => mean(reports.map((r) => r[key]));
  return {
    technicalDepthScore: average('technicalDepthScore'),
    resumeConsistencyScore: average('resumeConsistencyScore'),
    clarityScore: average('clarityScore'),
    pacingScore: average('pacingScore'),
  };
}
