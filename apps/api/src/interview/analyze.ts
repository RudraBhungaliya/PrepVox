import { hasMetric, mentions, type QuestionNode } from '@prepvox/shared';
import { KNOWN_TECH, topicOf } from '../resume/topics';

export type AnswerAnalysis = {
  intent: 'answer' | 'repeat' | 'skip' | 'end';
  quality: 'vague' | 'adequate' | 'strong';
  offTopic: boolean;
  /** A term used without any reasoning about why or how. */
  buzzword: string | null;
};

const REPEAT = /\b(repeat|say (that|it) again|come again|pardon|rephrase|didn'?t (catch|hear|understand)|what was the question)\b/i;
const SKIP = /\b(skip|next question|pass on this|move on|(don'?t|do not) (know|remember|recall)|no idea)\b/i;
const END = /\b(end|stop|finish) (the|this) interview\b/i;
const REASONING =
  /\b(because|since|so that|trade-?offs?|instead of|rather than|compared (to|with)|versus|the reason|downside|drawback|bottleneck|which meant|in order to|decided|chose|otherwise|measured|if we|failed|failure)\b/i;
const BUZZWORDS = [
  'scalable', 'scalability', 'microservices', 'event-driven', 'distributed', 'robust', 'best practices', 'optimized',
  'high availability', 'fault tolerant', 'eventual consistency', 'load balancing', 'real-time', 'machine learning',
  'clean architecture', 'serverless', 'caching', 'sharding', 'agile', 'cutting-edge', 'seamless', 'idempotent',
];
const WORK = /\b(built|build|wrote|design|deploy|test|debug|user|customer|team|code|service|server|database|data|request|system|project|feature|release|bug|latency|error|manager|deadline)/i;
const COMMON = new Set('about after again also because been before could does during from have into just like made make more most only other over some that their them then there these they this those through time used using very walk what when where which while will with work would your'.split(' '));

export function analyzeAnswer(text: string, node: QuestionNode): AnswerAnalysis {
  const words = text.trim().split(/\s+/).length;
  const short = words <= 14;
  const intent = short && END.test(text) ? 'end' : short && REPEAT.test(text) ? 'repeat' : short && SKIP.test(text) ? 'skip' : 'answer';

  const reasoning = (text.match(new RegExp(REASONING, 'gi')) ?? []).length;
  const numbers = hasMetric(text) || /\b\d+\b/.test(text);
  const detail = [reasoning > 0, reasoning > 2, numbers, words >= 60, KNOWN_TECH.some((t) => mentions(text, t))].filter(Boolean).length;
  const quality = words < 25 || detail <= 1 ? 'vague' : words >= 50 && detail >= 4 ? 'strong' : 'adequate';

  const buzzword = reasoning > 1 ? null : (BUZZWORDS.find((b) => mentions(text, b)) ?? null);
  return { intent, quality, buzzword, offTopic: intent === 'answer' && words >= 15 && isOffTopic(text, node) };
}

function isOffTopic(text: string, node: QuestionNode): boolean {
  if (WORK.test(text) || topicOf(text)) return false;
  const expected = new Set(terms([node.sourceClaim, node.primaryQuestion, node.topic, ...node.rubricCriteria].join(' ')));
  return !terms(text).some((t) => expected.has(t));
}

const terms = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter((t) => !COMMON.has(t));
