import {
  QUESTION_COUNT,
  QuestionGraph,
  blueprintPrompt,
  listClaims,
  type BlueprintConfig,
  type Engine,
  type QuestionNode,
  type ResumeProfile,
} from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import { AppError } from '../errors';
import type { Llm } from '../llm';
import { buildGraphWithRules } from './rules';

export async function generateBlueprint(
  profile: ResumeProfile,
  config: BlueprintConfig,
  llm: Llm | null,
  log: Pick<FastifyBaseLogger, 'warn'>,
): Promise<{ graph: QuestionGraph; focusAreas: string[]; engine: Engine }> {
  const claims = listClaims(profile).map((c) => c.text);
  if (!claims.length) {
    throw new AppError(422, 'NO_CLAIMS', 'Add at least one job or project detail to your profile so there is something to ask about.');
  }
  const target = QUESTION_COUNT[config.durationMin];
  let nodes: QuestionNode[] = [];
  let engine: Engine = 'rules';
  if (llm) {
    try {
      const draft = await llm.generate({
        name: 'question_graph',
        prompt: blueprintPrompt(profile, config),
        schema: QuestionGraph,
      });
      const grounded = groundNodes(draft.nodes, claims);
      if (grounded.length >= Math.min(target, claims.length) / 2) {
        nodes = grounded;
        engine = 'llm';
      } else {
        log.warn({ kept: grounded.length }, 'LLM questions were not grounded in the resume; using rules');
      }
    } catch (err) {
      log.warn({ err }, 'LLM blueprint generation failed; using rules');
    }
  }
  if (nodes.length < target) {
    const asked = new Set(nodes.map((n) => n.sourceClaim));
    const extra = buildGraphWithRules(profile, config).filter((n) => !asked.has(n.sourceClaim));
    nodes = [...nodes, ...extra];
  }
  nodes = nodes.slice(0, target).map((n, i) => ({ ...n, id: `q${i + 1}` }));
  const graph = QuestionGraph.parse({ nodes });
  return { graph, engine, focusAreas: [...new Set(nodes.map((n) => n.topic))].slice(0, 8) };
}

/**
 * Replaces each sourceClaim with the exact resume line it came from, and drops any question
 * whose claim cannot be matched to the resume.
 */
export function groundNodes(nodes: QuestionNode[], claims: string[]): QuestionNode[] {
  return nodes.flatMap((node) => {
    const match = closestClaim(node.sourceClaim, claims);
    return match ? [{ ...node, sourceClaim: match }] : [];
  });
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
