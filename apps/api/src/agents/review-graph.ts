import { Annotation, END, START, Send, StateGraph } from '@langchain/langgraph';
import {
  AnswerReview,
  ReviewSummary,
  answerReviewPrompt,
  answerScore,
  reviewSummaryPrompt,
  type Difficulty,
  type Engine,
  type EvaluationDraft,
} from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import { evaluateWithRules, scoreAnswer, summarizeScores, type Answered, type Scored } from '../evaluation/rules';
import type { Llm } from '../llm';

type Input = { targetRole: string; difficulty: Difficulty; answered: Answered[] };
type Reviewed = { index: number; scored: Scored; byModel: boolean };

const State = Annotation.Root({
  reviews: Annotation<Reviewed[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  draft: Annotation<EvaluationDraft | null>({ reducer: (_, next) => next, default: () => null }),
});

/**
 * Reviews an interview as a graph: every answer in parallel, then one summary.
 *
 *   START ⇉ review (one per question) → summarize → END
 *
 * One failed review falls back to rules for that answer only.
 */
export async function reviewInterview(
  input: Input,
  llm: Llm | null,
  log: Pick<FastifyBaseLogger, 'warn'>,
): Promise<{ draft: EvaluationDraft; engine: Engine }> {
  const { answered } = input;
  if (!llm) return { draft: evaluateWithRules(answered), engine: 'rules' };

  const graph = new StateGraph(State)
    .addNode('review', async ({ index }: { index: number }) => {
      const item = answered[index]!;
      try {
        const review = await llm.generate({
          name: 'answer_review',
          prompt: answerReviewPrompt(input, item.node, item.exchange),
          schema: AnswerReview,
        });
        return { reviews: [{ index, byModel: true, scored: toScored(item, review) }] };
      } catch (err) {
        log.warn({ err, question: item.node.id }, 'answer review failed; using rules for it');
        return { reviews: [{ index, byModel: false, scored: scoreAnswer(item) }] };
      }
    })
    .addNode('summarize', async ({ reviews }) => {
      const scored = [...reviews].sort((a, b) => a.index - b.index).map((r) => r.scored);
      // Totals are arithmetic, so they are never left to the model.
      const draft = summarizeScores(answered, scored);
      if (!reviews.some((r) => r.byModel)) return { draft };
      try {
        const summary = await llm.generate({
          name: 'review_summary',
          prompt: reviewSummaryPrompt(input, scored.map(({ feedback }, i) => ({ topic: answered[i]!.node.topic, ...feedback }))),
          schema: ReviewSummary,
          timeoutMs: 20_000,
        });
        return { draft: { ...draft, ...summary } };
      } catch (err) {
        log.warn({ err }, 'review summary failed; using rules for it');
        return { draft };
      }
    })
    .addConditionalEdges(START, () => answered.map((_, index) => new Send('review', { index })), ['review'])
    .addEdge('review', 'summarize')
    .addEdge('summarize', END)
    .compile();

  const { draft, reviews } = await graph.invoke({}, { maxConcurrency: 4 });
  const byModel = reviews.filter((r) => r.byModel).length;
  return { draft: draft!, engine: byModel * 2 >= answered.length ? 'llm' : 'rules' };
}

function toScored(item: Answered, review: AnswerReview): Scored {
  const { technicalDepth, clarity, resumeConsistency, quotes, ...feedback } = review;
  return {
    depth: technicalDepth,
    clarity,
    consistency: resumeConsistency,
    feedback: {
      ...feedback,
      questionNodeId: item.node.id,
      score: answerScore(review),
      quotes: quotes.filter((q) => wasSaid(q, item.answer)),
    },
  };
}

/** Models sometimes tidy up or invent quotes. Keep only words the candidate really said. */
export function wasSaid(quote: string, answer: string): boolean {
  const plain = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
  const wanted = plain(quote);
  return wanted.length > 0 && ` ${plain(answer)} `.includes(` ${wanted} `);
}
