import type { QuestionNode, TranscriptTurn } from '@prepvox/shared';
import { analyzeAnswer, intentOf, isAside } from './analyze';

export type Action =
  | 'REPEAT'
  | 'CLARIFY'
  | 'HINT'
  | 'WAIT'
  | 'REDIRECT'
  | 'PROBE_VAGUE'
  | 'PROBE_BUZZWORD'
  | 'PROBE_STRONG'
  | 'NEXT_QUESTION'
  | 'WRAP_UP';

export type Move = {
  action: Action;
  node: QuestionNode;
  /** Instruction for the model that phrases the reply. Empty when the prepared line is already right. */
  directive: string;
  /** What to say if there is no model or it is too slow. */
  fallback: string;
};

/** Projects are explored furthest; a fundamentals question is either known or not. */
const maxFollowUps = ({ kind }: QuestionNode) => (kind === 'project_deep_dive' ? 3 : kind === 'fundamentals' ? 1 : 2);
const MAX_HINTS = 2;
const WRAP_UP_MS = 45_000;
/** Below this much time per remaining question, stop digging and move on. */
const MIN_MS_PER_QUESTION = 100_000;

const ACKS = ['Thanks, that helps.', 'Okay, got it.', 'Understood.', 'Alright, that makes sense.'];

export function openingLine(name: string, targetRole: string, durationMin: number, isDrill: boolean, nodes: QuestionNode[]): string {
  const first = nodes[0]!;
  const hello = name ? `Hi ${name.split(/\s+/)[0]}` : 'Hi there';
  return isDrill
    ? `${hello}, let's take another run at ${nodes.length > 1 ? 'the questions that gave you trouble' : 'one question'}. ${first.primaryQuestion}`
    : `${hello}, thanks for joining. We have about ${durationMin} minutes for this ${targetRole} interview, and I'd like to talk through your own work. ${first.primaryQuestion}`;
}

export function closingLine(name: string): string {
  const who = name ? `, ${name.split(/\s+/)[0]}` : '';
  return `That's all the time we need${who}. Thank you for walking me through your work. Your feedback will be ready in a moment.`;
}

/** Decides what the interviewer does next. The transcript is the only state it needs. */
export function decideMove(input: {
  nodes: QuestionNode[];
  turns: Pick<TranscriptTurn, 'role' | 'content' | 'questionNodeId'>[];
  remainingMs: number;
  candidateName: string;
}): Move {
  const { nodes, turns, remainingMs } = input;
  const answer = turns.at(-1)?.content ?? '';
  const currentId = turns.findLast((t) => t.role === 'INTERVIEWER')?.questionNodeId;
  const index = Math.max(0, nodes.findIndex((n) => n.id === currentId));
  const node = nodes[index]!;
  const next = nodes[index + 1];
  const asked = turns.filter((t) => t.role === 'INTERVIEWER' && t.questionNodeId === node.id).map((t) => t.content);
  const earlier = turns.slice(0, -1).filter((t) => t.role === 'CANDIDATE' && t.questionNodeId === node.id).map((t) => t.content);
  // Asking for a hint or a repeat does not use up a follow-up.
  const followUps = earlier.filter((text) => !isAside(text)).length;
  const lastQuestion = asked.at(-1)?.split(/(?<=[.?!])\s+/).findLast((s) => s.endsWith('?')) ?? node.primaryQuestion;
  const ack = ACKS[turns.length % ACKS.length]!;

  const wrapUp = (): Move => ({ action: 'WRAP_UP', node, directive: '', fallback: closingLine(input.candidateName) });
  const advance = (lead = ack): Move =>
    next
      ? {
          action: 'NEXT_QUESTION',
          node: next,
          directive: `Acknowledge their answer in a few words, then ask this question, keeping its specifics: "${next.primaryQuestion}"`,
          fallback: `${lead} ${next.primaryQuestion}`,
        }
      : wrapUp();
  const probe = (action: Action, directive: string, fallback: string): Move => ({ action, node, directive, fallback });
  /** The first prepared follow-up that has not been asked yet. */
  const unused = (options: string[]) => options.find((o) => !asked.some((a) => a.includes(o)));

  const analysis = analyzeAnswer(answer, node);
  if (analysis.intent === 'end' || remainingMs < WRAP_UP_MS) return wrapUp();
  if (analysis.intent === 'repeat') {
    return probe('REPEAT', `They asked you to repeat. Ask your last question again in simpler words: "${lastQuestion}"`, `Of course. ${lastQuestion}`);
  }
  if (analysis.intent === 'wait') return probe('WAIT', '', 'Take your time.');
  if (analysis.intent === 'clarify') {
    return probe(
      'CLARIFY',
      `They asked what you mean: "${answer}". Say what you are after in plain words, without giving the answer away, then ask again: "${lastQuestion}"`,
      `Sure. I'm asking about ${node.topic}. ${unused(node.followUpTriggers.whenVague) ?? lastQuestion}`,
    );
  }
  if (analysis.intent === 'hint') {
    if (earlier.filter((text) => intentOf(text) === 'hint').length >= MAX_HINTS) {
      return probe('HINT', '', 'I have no more hints for this one. What is your best guess? You can also say skip.');
    }
    return probe(
      'HINT',
      `They asked for a hint on: "${lastQuestion}". Point them to one thing to think about, without stating the answer, then ask them to have a go. A good answer covers: ${node.rubricCriteria.join('; ')}`,
      `Here's a way in. ${unused(node.followUpTriggers.whenVague) ?? `Start with the simplest part of ${node.topic}. What do you know about it?`}`,
    );
  }
  if (analysis.intent === 'skip') return advance("That's fine, let's move on.");
  if (followUps >= maxFollowUps(node)) return advance();

  const hurried = next !== undefined && remainingMs / (nodes.length - index) < MIN_MS_PER_QUESTION;
  if (hurried && (analysis.quality !== 'vague' || followUps > 0)) return advance();

  const REDIRECT_LEAD = 'Let me bring us back to your work.';
  if (analysis.offTopic && !asked.some((a) => a.includes(REDIRECT_LEAD))) {
    return probe('REDIRECT', `Politely steer them back to the question: "${node.primaryQuestion}"`, `${REDIRECT_LEAD} ${unused(node.followUpTriggers.whenVague) ?? node.primaryQuestion}`);
  }
  if (analysis.buzzword) {
    const term = analysis.buzzword;
    return probe('PROBE_BUZZWORD', `They said "${term}" without explaining it. Ask what it meant concretely in this system and what it cost them.`, `You mentioned "${term}". What did that mean in practice here, and what did it cost you?`);
  }
  if (analysis.quality === 'vague') {
    const question = unused(node.followUpTriggers.whenVague);
    if (!question) return advance();
    return probe('PROBE_VAGUE', `The answer lacked specifics. Ask for the missing detail, along the lines of: "${question}"`, `I'd like a bit more detail. ${question}`);
  }
  const digging = node.kind === 'project_deep_dive';
  if (digging || (analysis.quality === 'strong' && followUps === 0)) {
    const question = unused(node.followUpTriggers.whenStrong);
    if (question) return probe('PROBE_STRONG', `Push one level deeper on something they said, along the lines of: "${question}"`, `${followUps === 0 ? "Good, let's go a level deeper." : 'Okay, one level further.'} ${question}`);
  }
  return advance();
}
