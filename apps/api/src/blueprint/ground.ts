import type { QuestionNode } from '@prepvox/shared';

/**
 * Replaces each sourceClaim with the exact resume line it came from, and drops any question
 * whose claim cannot be matched to the resume. Follow-ups that are notes, not questions, go too.
 */
export function groundNodes(nodes: QuestionNode[], claims: string[], skills: string[] = []): QuestionNode[] {
  return nodes.flatMap((node) => {
    const match = closestClaim(node.sourceClaim, node.kind === 'fundamentals' ? [...claims, ...skills] : claims);
    return match ? [{ ...node, sourceClaim: match, followUpTriggers: speakable(node.followUpTriggers) }] : [];
  });
}

/**
 * Follow-ups can be read aloud word for word. Models sometimes write them as notes instead, such
 * as "Ask them to name the cached entity".
 */
function speakable({ whenVague, whenStrong }: QuestionNode['followUpTriggers']): QuestionNode['followUpTriggers'] {
  const questions = (options: string[], otherwise: string) => {
    const kept = options.filter((o) => o.trim().endsWith('?') && !/^(ask|clarify|probe|check|find out)\b/i.test(o.trim()));
    return kept.length ? kept : [otherwise];
  };
  return {
    whenVague: questions(whenVague, 'Can you walk me through one specific example, step by step?'),
    whenStrong: questions(whenStrong, 'What was the hardest part to get right, and why?'),
  };
}

function closestClaim(text: string, claims: string[]): string | null {
  const wanted = tokens(text);
  if (!wanted.size) return null;
  let best: { claim: string; score: number } | null = null;
  for (const claim of claims) {
    const have = tokens(claim);
    const shared = [...wanted].filter((t) => have.has(t)).length;
    const score = (2 * shared) / (wanted.size + have.size);
    if (!best || score > best.score) best = { claim, score };
  }
  return best && best.score >= 0.7 ? best.claim : null;
}

const tokens = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
