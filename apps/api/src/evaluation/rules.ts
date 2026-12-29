import {
  hasMetric,
  mentions,
  type EvaluationDraft,
  type QuestionFeedback,
  type QuestionNode,
  type TranscriptTurn,
} from '@prepvox/shared';
import { KNOWN_TECH, topicOf } from '../resume/topics';

export type Answered = { node: QuestionNode; exchange: TranscriptTurn[]; answer: string };

const REASON = /\b(because|since|so that|the reason|in order to|which meant|decided|chose)\b/gi;
const TRADEOFF = /\b(trade-?offs?|instead of|rather than|compared (to|with)|versus|downside|drawback|alternatives?|considered|at the cost)\b/gi;
const FAILURE = /\b(fail(s|ed|ure)?|timeouts?|retr(y|ies)|fall ?back|outage|crash(ed)?|bottleneck|race condition|alert(s|ed)?|monitor(ing|ed)?|rollback)\b/gi;
const MEASURE = /\b(measured?|baseline|before and after|compared|benchmark|load test|p\d\d|percentile|dashboard|metrics?|profil(ed|ing)|a\/b)\b/gi;
const SITUATION = /\b(when|at the time|initially|the problem|the goal|we needed|we had|originally)\b/gi;
const RESULT = /\b(as a result|in the end|resulted|reduced|improved|increased|dropped|went from|which led|finally|outcome|learned)\b/gi;
const OWNERSHIP = /\bI\s+(\w+ed|built|wrote|led|chose|ran|made|set|found)\b/g;
const FILLER = /\b(um+|uh+|like,|you know|basically|sort of|kind of|i mean)\b/gi;

const OFF_CLAIM_MAX = 50;

const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
const clamp = (n: number) => Math.round(Math.min(95, Math.max(5, n)));
const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean).length;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export type Scored = { depth: number; clarity: number; consistency: number; feedback: QuestionFeedback };

/** Scores what can be observed in the words themselves. A rough guide for when no model is set up. */
export function evaluateWithRules(answered: Answered[]): EvaluationDraft {
  return summarizeScores(answered, answered.map(scoreAnswer));
}

/** Combines per-answer scores, and writes strengths and weak areas from them. */
export function summarizeScores(answered: Answered[], scored: Scored[]): EvaluationDraft {
  const depth = clamp(mean(scored.map((s) => s.depth)));
  const clarity = clamp(mean(scored.map((s) => s.clarity)));
  const consistency = clamp(mean(scored.map((s) => s.consistency)));
  const byScore = [...answered.keys()].sort((a, b) => scored[b]!.feedback.score - scored[a]!.feedback.score);
  const best = byScore[0];
  const worst = byScore.at(-1);

  const strengths: string[] = [];
  const weakAreas: string[] = [];
  const judge = (score: number, good: string, bad: string) =>
    score >= 65 ? strengths.push(good) : score < 55 && weakAreas.push(bad);
  judge(depth, 'You explained why things were built the way they were, not just what you used.', 'Go beyond naming tools: say why you chose each one, what you gave up, and how it fails.');
  judge(clarity, 'Your answers had a clear shape, from the problem to the result.', 'Give each answer a shape: the situation, what you did, and what changed.');
  judge(consistency, 'You backed up the claims on your resume with specifics.', 'Prepare the story behind each number on your resume: the baseline, how you measured it, and your own part.');
  if (best !== undefined && scored[best]!.feedback.score >= 60) strengths.push(`Your strongest answer was on ${answered[best]!.node.topic}.`);
  if (worst !== undefined && scored[worst]!.feedback.score < 65) weakAreas.push(`Your weakest answer was on ${answered[worst]!.node.topic}. Practise that one first.`);

  return {
    technicalDepthScore: depth,
    clarityScore: clarity,
    resumeConsistencyScore: consistency,
    strengths,
    weakAreas,
    perQuestionFeedback: scored.map((s) => s.feedback),
  };
}

export function scoreAnswer({ node, answer }: Answered): Scored {
  const words = wordsOf(answer);
  const has = {
    reason: count(answer, REASON),
    tradeoff: count(answer, TRADEOFF),
    failure: count(answer, FAILURE),
    measure: count(answer, MEASURE),
    situation: count(answer, SITUATION),
    result: count(answer, RESULT),
    ownership: count(answer, OWNERSHIP),
    number: hasMetric(answer),
    tech: KNOWN_TECH.filter((t) => mentions(answer, t)).length,
  };
  // A few words cannot show much, whatever they are.
  const substance = Math.min(1, words / 80);
  const cap = (n: number, max: number) => Math.min(n, max);

  const depth = clamp(
    15 + substance * (15 + cap(has.reason, 3) * 7 + cap(has.tradeoff, 2) * 11 + cap(has.failure, 2) * 8 + cap(has.tech, 2) * 4 + (has.number ? 8 : 0)),
  );
  const rambling = Math.max(0, words - 350) / 10;
  const filler = (count(answer, FILLER) / Math.max(words, 1)) * 400;
  const clarity = clamp(
    20 + substance * (25 + cap(has.situation, 2) * 8 + cap(has.result, 2) * 11 + cap(has.reason, 2) * 6) - rambling - Math.min(filler, 20),
  );
  const claimTerms = [...new Set((node.sourceClaim.match(/[\p{L}\p{N}][\p{L}\p{N}.+#-]{3,}/gu) ?? []).map((t) => t.replace(/[.-]+$/, '')))];
  const covered = claimTerms.length ? claimTerms.filter((t) => mentions(answer, t)).length / claimTerms.length : 0;
  const claimHasMetric = hasMetric(node.sourceClaim);
  // An answer that never touches the claim cannot back it up, however good it sounds.
  const consistency = covered === 0 ? clamp(10 + substance * 20) : clamp(
    15 + substance * (15 + Math.min(1, covered * 2) * 25 + cap(has.ownership, 2) * 8 + (claimHasMetric ? cap(has.measure, 2) * 10 + (has.number ? 8 : 0) : 20)),
  );
  if (node.kind === 'fundamentals') return scoreFundamentals(node, answer, clarity);
  const judged = clamp(depth * 0.45 + consistency * 0.3 + clarity * 0.25);
  // However well argued, an answer about something else is not a strong point.
  const score = covered === 0 ? Math.min(judged, OFF_CLAIM_MAX) : judged;

  const wentWell = [
    has.tradeoff > 0 && 'You compared your choice with an alternative.',
    has.reason > 0 && has.tradeoff === 0 && 'You gave a reason for what you did.',
    has.failure > 0 && 'You talked about what can go wrong.',
    has.number && 'You used concrete numbers.',
    has.ownership > 0 && 'You were clear about what you did yourself.',
  ].filter((x): x is string => Boolean(x));
  const missing = [
    covered === 0 && words >= 40 && 'You did not mention the work this question was about.',
    words < 40 && 'The answer was too short to judge. Aim for 60 to 90 seconds.',
    has.tradeoff === 0 && node.kind !== 'behavioral' && 'No alternative or trade-off was mentioned.',
    claimHasMetric && has.measure === 0 && 'You did not say how the number on your resume was measured.',
    has.ownership === 0 && 'It was hard to tell what you did yourself.',
    has.result === 0 && 'The outcome was not stated.',
    has.failure === 0 && (node.kind === 'technical' || node.kind === 'system_design') && 'You did not say how it fails or how you would notice.',
  ].filter((x): x is string => Boolean(x));

  return {
    depth,
    clarity,
    consistency,
    feedback: {
      questionNodeId: node.id,
      score,
      answerSummary: summarize(answer),
      quotes: [],
      wentWell: wentWell.slice(0, 4),
      missing: missing.slice(0, 4),
      strongerAnswer: outline(node),
    },
  };
}

/** Checks which expected facts the answer touches on. It cannot tell whether they were explained correctly. */
function scoreFundamentals(node: QuestionNode, answer: string, clarity: number): Scored {
  const stems = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).map((w) => w.slice(0, 5)));
  const said = stems(answer);
  const share = (criterion: string) => {
    const wanted = [...stems(criterion)];
    return wanted.length ? wanted.filter((w) => said.has(w)).length / wanted.length : 0;
  };
  const covered = node.rubricCriteria.filter((c) => share(c) >= 0.3);
  const missed = node.rubricCriteria.filter((c) => !covered.includes(c));
  const words = wordsOf(answer);
  const depth = clamp(10 + (covered.length / node.rubricCriteria.length) * 65 * Math.min(1, words / 25) + Math.min(words / 60, 1) * 15);
  return {
    depth,
    clarity,
    consistency: depth,
    feedback: {
      questionNodeId: node.id,
      score: clamp(depth * 0.75 + clarity * 0.25),
      answerSummary: summarize(answer),
      quotes: [],
      wentWell: covered.map((c) => `You touched on a key point: ${c}.`),
      missing: missed.map((c) => `We did not hear this: ${c}.`),
      strongerAnswer: [
        ...node.rubricCriteria.map((c) => `Cover this point: ${c}.`),
        'Give a small example of it, ideally from something you built.',
      ].slice(0, 6),
    },
  };
}

function summarize(answer: string): string {
  const words = answer.split(/\s+/);
  return words.length <= 45 ? `“${answer}”` : `“${words.slice(0, 45).join(' ')}…”`;
}

function outline(node: QuestionNode): string[] {
  const topic = topicOf(node.sourceClaim);
  const subject = topic && /^[A-Z]/.test(topic.term) ? topic.term : 'your approach';
  const metric = hasMetric(node.sourceClaim);
  const start = `Set the scene in one sentence: what was wrong before you did this: “${node.sourceClaim}”`;
  if (node.kind === 'behavioral') {
    return [start, 'Name one specific moment and who was involved.', 'Say what you did and why, using “I”.', 'Finish with how it ended and what you do differently now.'];
  }
  if (node.kind === 'system_design') {
    return ['Describe the current design in two sentences, with rough numbers for today’s load.', 'Name the first bottleneck and why it is the first.', `Propose one change, covering the role of ${subject}.`, 'State what that change costs, such as consistency, money or complexity.', 'Explain how you would roll it out safely.'];
  }
  return [
    start,
    `Explain the decision: why ${subject}, and one alternative you turned down.`,
    'Walk through how it works for a single request or record.',
    metric ? 'Give the number, the baseline it is compared with, and how you measured both.' : 'State what changed afterwards, with a number if you have one.',
    'Close with one limitation, and what you would do about it now.',
  ];
}

const between = (value: number, [zeroLow, low, high, zeroHigh]: readonly [number, number, number, number]) =>
  value < low ? Math.max(0, (value - zeroLow) / (low - zeroLow)) : value > high ? Math.max(0, (zeroHigh - value) / (zeroHigh - high)) : 1;

/** Scores speaking speed (when spoken) and answer length. Always computed, never left to a model. */
export function pacingScore(turns: TranscriptTurn[]): number {
  const answers = turns.filter((t) => t.role === 'CANDIDATE');
  if (!answers.length) return 0;
  const length = mean(answers.map((t) => between(wordsOf(t.content), [0, 45, 200, 500])));
  const spoken = answers.filter((t) => (t.audioMeta?.durationMs ?? 0) >= 3000);
  if (!spoken.length) return clamp(length * 100);
  const minutes = spoken.reduce((sum, t) => sum + t.audioMeta!.durationMs, 0) / 60_000;
  const speed = between(spoken.reduce((sum, t) => sum + wordsOf(t.content), 0) / minutes, [50, 110, 175, 260]);
  return clamp((length * 0.5 + speed * 0.5) * 100);
}
