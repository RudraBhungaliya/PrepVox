import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import {
  QUESTION_COUNT,
  QuestionCritique,
  QuestionGraph,
  blueprintPrompt,
  critiquePrompt,
  planKinds,
  skillLines,
  type BlueprintConfig,
  type JobMatch,
  type QuestionKind,
  type QuestionNode,
  type ResumeProfile,
} from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import { groundNodes } from '../blueprint/ground';
import type { Llm } from '../llm';

const MAX_DRAFTS = 2;
/** Someone is watching a spinner: past this, use what has been accepted so far. */
const BUDGET_MS = 60_000;

type Input = { profile: ResumeProfile; config: BlueprintConfig; claims: string[]; job: JobMatch | null };

const State = Annotation.Root({
  /** Questions that passed every check. */
  accepted: Annotation<QuestionNode[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  /** Questions from the latest draft that are still being checked. */
  candidates: Annotation<QuestionNode[]>({ reducer: (_, next) => next, default: () => [] }),
  problems: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  drafts: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
});

/**
 * Plans questions as a graph: draft, ground, critique, and draft replacements for rejects.
 *
 *   START → draft → ground → critique → draft (while short, up to MAX_DRAFTS) → END
 *
 * Never throws. A failed step keeps whatever has been accepted.
 */
export async function planQuestions(
  { profile, config, claims, job }: Input,
  llm: Llm,
  log: Pick<FastifyBaseLogger, 'warn'>,
): Promise<QuestionNode[]> {
  const target = QUESTION_COUNT[config.durationMin];
  const skills = skillLines(profile);
  const kinds = planKinds(config.roundType, config.durationMin);
  const deadline = Date.now() + BUDGET_MS;
  const timeLeft = () => Math.max(1000, deadline - Date.now());

  const graph = new StateGraph(State)
    .addNode('draft', async ({ accepted, problems, drafts }) => {
      const redraft = drafts > 0
        ? { count: target - accepted.length, kinds: missingKinds(kinds, accepted), covered: accepted.map((n) => `${n.sourceClaim} (${n.primaryQuestion})`), problems: problems.slice(-12) }
        : undefined;
      try {
        const draft = await llm.generate({
          name: 'question_graph',
          prompt: blueprintPrompt(profile, config, job, redraft),
          schema: QuestionGraph,
          timeoutMs: timeLeft(),
        });
        // Ids from separate drafts can clash.
        return { candidates: draft.nodes.map((n, i) => ({ ...n, id: `d${drafts}-${i + 1}` })), drafts: 1 };
      } catch (err) {
        log.warn({ err }, 'question draft failed');
        return { candidates: [], drafts: MAX_DRAFTS };
      }
    })
    .addNode('ground', ({ candidates, accepted }) => {
      const problems: string[] = [];
      const kept: QuestionNode[] = [];
      for (const candidate of candidates) {
        const [node] = groundNodes([candidate], claims, skills);
        if (!node) problems.push(`No resume line matches "${candidate.sourceClaim.slice(0, 120)}".`);
        else if ([...accepted, ...kept].some((n) => sameQuestion(n, node))) problems.push(`Repeats "${node.primaryQuestion.slice(0, 120)}".`);
        else kept.push(node);
      }
      return { candidates: kept, problems };
    })
    .addNode('critique', async ({ candidates }) => {
      if (!candidates.length) return {};
      let rejected = new Map<string, string>();
      try {
        const { verdicts } = await llm.generate({
          name: 'critique',
          prompt: critiquePrompt(config, candidates),
          schema: QuestionCritique,
          timeoutMs: Math.min(timeLeft(), 20_000),
        });
        rejected = new Map(verdicts.filter((v) => !v.keep).map((v) => [v.id, v.problem || 'It was not specific enough.']));
      } catch (err) {
        // Grounded questions are usable without a second opinion.
        log.warn({ err }, 'question critique failed');
      }
      return {
        accepted: candidates.filter((n) => !rejected.has(n.id)),
        problems: candidates.flatMap((n) => (rejected.has(n.id) ? [`"${n.primaryQuestion.slice(0, 120)}": ${rejected.get(n.id)}`] : [])),
        candidates: [],
      };
    })
    .addEdge(START, 'draft')
    .addEdge('draft', 'ground')
    .addEdge('ground', 'critique')
    .addConditionalEdges(
      'critique',
      ({ accepted, drafts }) => (accepted.length < target && drafts < MAX_DRAFTS && Date.now() < deadline - 10_000 ? 'draft' : END),
      ['draft', END],
    )
    .compile();

  const { accepted } = await graph.invoke({});
  return accepted.slice(0, target);
}

const sameQuestion = (a: QuestionNode, b: QuestionNode) =>
  a.primaryQuestion.toLowerCase() === b.primaryQuestion.toLowerCase() || (a.sourceClaim === b.sourceClaim && a.kind === b.kind && (a.kind !== 'fundamentals' || a.topic.toLowerCase() === b.topic.toLowerCase()));

/** The kinds still to be filled, in plan order. */
function missingKinds(plan: QuestionKind[], accepted: QuestionNode[]): QuestionKind[] {
  const have = accepted.map((n) => n.kind);
  return plan.filter((kind) => {
    const at = have.indexOf(kind);
    if (at === -1) return true;
    have.splice(at, 1);
    return false;
  });
}
