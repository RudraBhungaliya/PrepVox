import type { PrismaClient, EvaluationReportRow } from '@prepvox/db';
import {
  EvaluationDraft,
  EvaluationReport,
  QuestionGraph,
  ResumeProfile,
  evaluationPrompt,
  overallScore,
  type Engine,
  type QuestionFeedback,
  type QuestionNode,
  type RetryDrill,
  type TranscriptTurn,
} from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import { toTurn } from '../interview/lifecycle';
import type { Llm } from '../llm';
import { evaluateWithRules, pacingScore, type Answered } from './rules';

const DRILL_BELOW = 70;
const MAX_DRILLS = 3;

/** Pairs each question with what was said about it, leaving out questions that got no answer. */
export function groupAnswers(nodes: QuestionNode[], turns: TranscriptTurn[]): Answered[] {
  return nodes.flatMap((node) => {
    const exchange = turns.filter((t) => t.questionNodeId === node.id);
    const answer = exchange.filter((t) => t.role === 'CANDIDATE').map((t) => t.content).join(' ');
    return answer ? [{ node, exchange, answer }] : [];
  });
}

export async function evaluate(
  input: { profile: ResumeProfile; targetRole: string; difficulty: Parameters<typeof evaluationPrompt>[1]['difficulty']; answered: Answered[] },
  llm: Llm | null,
  log: Pick<FastifyBaseLogger, 'warn'>,
): Promise<{ draft: EvaluationDraft; engine: Engine }> {
  const { answered, profile } = input;
  const rules = evaluateWithRules(answered);
  if (!llm) return { draft: rules, engine: 'rules' };
  try {
    const draft = await llm.generate({
      name: 'evaluation',
      prompt: evaluationPrompt(profile, input, answered),
      schema: EvaluationDraft,
      timeoutMs: 60_000,
    });
    // One entry per answered question, in order, whatever the model returned.
    const perQuestionFeedback = rules.perQuestionFeedback.map(
      (own) => draft.perQuestionFeedback.find((f) => f.questionNodeId === own.questionNodeId) ?? own,
    );
    return { draft: { ...draft, perQuestionFeedback }, engine: 'llm' };
  } catch (err) {
    log.warn({ err }, 'LLM evaluation failed; using rules');
    return { draft: rules, engine: 'rules' };
  }
}

export function pickDrills(feedback: QuestionFeedback[], nodes: QuestionNode[]): RetryDrill[] {
  return feedback
    .filter((f) => f.score < DRILL_BELOW)
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_DRILLS)
    .map((f) => ({
      questionNodeId: f.questionNodeId,
      topic: nodes.find((n) => n.id === f.questionNodeId)?.topic ?? 'Question',
      goal: f.missing[0] ?? 'Give a fuller, more specific answer.',
    }));
}

export function toReportDto(row: EvaluationReportRow): EvaluationReport {
  return EvaluationReport.parse({
    ...row,
    strengths: row.strengthsJson,
    weakAreas: row.weakAreasJson,
    perQuestionFeedback: row.perQuestionFeedbackJson,
    retryDrills: row.retryDrillsJson,
    createdAt: row.createdAt.toISOString(),
  });
}

/** Creates each session's report once, however many requests ask for it. */
export class ReportService {
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly db: PrismaClient,
    private readonly llm: Llm | null,
    private readonly log: FastifyBaseLogger,
  ) {}

  ensure(sessionId: string): void {
    if (this.running.has(sessionId)) return;
    const work = this.create(sessionId)
      .catch((err: unknown) => this.log.error({ err, sessionId }, 'report generation failed'))
      .finally(() => this.running.delete(sessionId));
    this.running.set(sessionId, work);
  }

  /** Waits for reports in progress, so shutting down does not lose them. */
  async drain(): Promise<void> {
    await Promise.all(this.running.values());
  }

  private async create(sessionId: string): Promise<void> {
    const session = await this.db.interviewSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: {
        report: { select: { id: true } },
        turns: { orderBy: { timestampMs: 'asc' } },
        blueprint: { include: { resume: true } },
      },
    });
    if (session.report) return;
    const { blueprint } = session;
    const turns = session.turns.map(toTurn);
    const { nodes } = QuestionGraph.parse(blueprint.questionGraphJson);
    const answered = groupAnswers(nodes, turns);
    if (!answered.length) return;
    const { draft, engine } = await evaluate(
      {
        profile: ResumeProfile.parse(blueprint.resume.parsedJson),
        targetRole: blueprint.targetRole,
        difficulty: blueprint.difficulty,
        answered,
      },
      this.llm,
      this.log,
    );
    const scores = {
      technicalDepthScore: draft.technicalDepthScore,
      clarityScore: draft.clarityScore,
      resumeConsistencyScore: draft.resumeConsistencyScore,
      pacingScore: pacingScore(turns),
    };
    await this.db.evaluationReport.upsert({
      where: { sessionId },
      update: {},
      create: {
        sessionId,
        ...scores,
        overallScore: overallScore(scores),
        strengthsJson: draft.strengths,
        weakAreasJson: draft.weakAreas,
        perQuestionFeedbackJson: draft.perQuestionFeedback,
        retryDrillsJson: pickDrills(draft.perQuestionFeedback, nodes),
        engine,
      },
    });
  }
}
