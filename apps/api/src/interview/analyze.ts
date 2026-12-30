import { hasMetric, mentions, type QuestionNode } from '@prepvox/shared';
import { KNOWN_TECH, topicOf } from '../resume/topics';

export type Intent = 'answer' | 'repeat' | 'clarify' | 'hint' | 'wait' | 'skip' | 'end';

export type AnswerAnalysis = {
  intent: Intent;
  quality: 'vague' | 'adequate' | 'strong';
  offTopic: boolean;
  /** A term used without any reasoning about why or how. */
  buzzword: string | null;
};

const REPEAT = /\b(repeat|say (that|it) again|come again|pardon|rephrase|didn'?t (catch|hear|understand)|what was the question)\b/i;
const SKIP = /\b(skip|next question|pass on this|move on|(don'?t|do not) (know|remember|recall)|no idea)\b/i;
const END = /\b(end|stop|finish) (the|this) interview\b/i;
const HINT = /\b((a|any|another|little|small) (hint|clue|nudge)|hint,? please)\b/i;
const CLARIFY =
  /\b(what do you mean|what (exactly )?are you asking|not sure what you(’|')?(re| are) asking|(can|could|would) you (please )?(clarify|be more specific|explain (the|that|your) question))\b|^(sorry,? |so,? )*(do|did) you mean\b/i;
const WAIT =
  /\b((give me|i need|can i (have|take|get)) (just )?(a|one|a few|some|another) (moment|second|sec|minute|time)s?( to think)?|let me think( about (that|it|this))?( for a (moment|second|sec|minute))?)\b|^((just|okay|ok|sorry|um+|uh+|hmm+),? )*(hold on|hang on|(one|a|just a) (moment|second|sec|minute))\b/i;
const REASONING =
  /\b(because|since|so that|trade-?offs?|instead of|rather than|compared (to|with)|versus|the reason|downside|drawback|bottleneck|which meant|in order to|decided|chose|otherwise|measured|if we|failed|failure)\b/i;
const BUZZWORDS = [
  'scalable', 'scalability', 'microservices', 'event-driven', 'distributed', 'robust', 'best practices', 'optimized',
  'high availability', 'fault tolerant', 'eventual consistency', 'load balancing', 'real-time', 'machine learning',
  'clean architecture', 'serverless', 'caching', 'sharding', 'agile', 'cutting-edge', 'seamless', 'idempotent',
];
const WORK = /\b(built|build|wrote|design|deploy|test|debug|user|customer|team|code|service|server|database|data|request|system|project|feature|release|bug|latency|error|manager|deadline)/i;
const COMMON = new Set('about after again also because been before could does during from have into just like made make more most only other over some that their them then there these they this those through time used using very walk what when where which while will with work would your'.split(' '));

/** What the candidate wants. Only short turns can be requests, so a real answer is never mistaken for one. */
export function intentOf(text: string): Intent {
  const words = wordCount(text);
  if (words <= 25 && CLARIFY.test(text)) return 'clarify';
  if (words > 14) return 'answer';
  if (END.test(text)) return 'end';
  if (HINT.test(text)) return 'hint';
  if (REPEAT.test(text)) return 'repeat';
  if (SKIP.test(text)) return 'skip';
  // "Let me think. We used Redis" already holds an answer.
  if (WAIT.test(text) && wordCount(text.replace(WAIT, '')) <= 3) return 'wait';
  return 'answer';
}

/** Turns that are about the conversation, not an attempt at the question. They are never scored. */
export const isAside = (text: string) => ['repeat', 'clarify', 'hint', 'wait'].includes(intentOf(text));

/** An attempt at the question, rather than a request to skip it, end, or anything else. */
export const isAttempt = (text: string) => intentOf(text) === 'answer';

const wordCount = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

export function analyzeAnswer(text: string, node: QuestionNode): AnswerAnalysis {
  const words = text.trim().split(/\s+/).length;
  const intent = intentOf(text);

  const reasoning = (text.match(new RegExp(REASONING, 'gi')) ?? []).length;
  const numbers = hasMetric(text) || /\b\d+\b/.test(text);
  const detail = [reasoning > 0, reasoning > 2, numbers, words >= 60, KNOWN_TECH.some((t) => mentions(text, t))].filter(Boolean).length;
  const quality = words < 25 || detail <= 1 ? 'vague' : words >= 50 && detail >= 4 ? 'strong' : 'adequate';

  const buzzword = reasoning > 1 ? null : (BUZZWORDS.find((b) => mentions(text, b)) ?? null);
  return { intent, quality, buzzword, offTopic: intent === 'answer' && words >= 15 && node.kind !== 'behavioral' && node.kind !== 'experience' && isOffTopic(text, node) };
}

/** Not used for questions about people and teamwork, where good answers share few words with the question. */
function isOffTopic(text: string, node: QuestionNode): boolean {
  if (WORK.test(text) || topicOf(text)) return false;
  const expected = new Set(terms([node.sourceClaim, node.primaryQuestion, node.topic, ...node.rubricCriteria].join(' ')));
  return !terms(text).some((t) => expected.has(t));
}

const terms = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((t) => !COMMON.has(t));
