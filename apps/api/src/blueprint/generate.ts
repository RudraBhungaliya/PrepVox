import {
  QUESTION_COUNT,
  QuestionGraph,
  listClaims,
  matchJob,
  type BlueprintConfig,
  type Engine,
  type JobMatch,
  type QuestionNode,
  type ResumeProfile,
} from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import { planQuestions } from '../agents/question-graph';
import { AppError } from '../errors';
import type { Llm } from '../llm';
import { readJobSkills } from './job';
import { buildGapNode, buildGraphWithRules } from './rules';

export async function generateBlueprint(
  profile: ResumeProfile,
  config: BlueprintConfig,
  llm: Llm | null,
  log: Pick<FastifyBaseLogger, 'warn'>,
): Promise<{ graph: QuestionGraph; focusAreas: string[]; engine: Engine; job: JobMatch | null }> {
  const claims = listClaims(profile).map((c) => c.text);
  if (!claims.length) {
    throw new AppError(422, 'NO_CLAIMS', 'Add at least one job or project detail to your profile so there is something to ask about.');
  }
  const target = QUESTION_COUNT[config.durationMin];
  const job = config.jobDescription ? matchJob(await readJobSkills(config.jobDescription, llm, log), profile) : null;
  let nodes: QuestionNode[] = [];
  let engine: Engine = 'rules';
  if (llm) {
    const planned = await planQuestions({ profile, config, claims, job }, llm, log);
    if (planned.length >= Math.min(target, claims.length) / 2) {
      nodes = planned;
      engine = 'llm';
    } else {
      log.warn({ kept: planned.length }, 'the planner produced too few usable questions; using rules');
    }
  }
  if (nodes.length < target) {
    const asked = new Set(nodes.map((n) => n.sourceClaim));
    const extra = buildGraphWithRules(profile, config, job).filter((n) => !asked.has(n.sourceClaim));
    nodes = [...nodes, ...extra];
  }
  nodes = nodes.slice(0, target);
  // Longer rounds end on the biggest gap between the job and the resume.
  const gap = job?.missing[0];
  const gapNode = gap && config.durationMin >= 20 ? buildGapNode('gap', gap, profile, job) : null;
  if (gapNode) nodes = [...nodes.slice(0, target - 1), gapNode];
  nodes = nodes.map((n, i) => ({ ...n, id: `q${i + 1}` }));
  const graph = QuestionGraph.parse({ nodes });
  return { graph, engine, job, focusAreas: [...new Set(nodes.map((n) => n.topic))].slice(0, 8) };
}
