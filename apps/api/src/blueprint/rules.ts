import {
  listClaims,
  mentions,
  mentionsSkill,
  planKinds,
  type BlueprintConfig,
  type Difficulty,
  type JobMatch,
  type QuestionKind,
  type QuestionNode,
  type ResumeClaim,
  type ResumeProfile,
} from '@prepvox/shared';
import { topicOf } from '../resume/topics';
import { pickFundamentals, type Fundamental } from './fundamentals';

type ClaimKind = Exclude<QuestionKind, 'fundamentals' | 'project_deep_dive'>;

const MAX_SPOKEN_WORDS = 24;

/** Builds a question plan from resume lines alone, with no model. */
export function buildGraphWithRules(profile: ResumeProfile, config: BlueprintConfig, job: JobMatch | null = null): QuestionNode[] {
  const claims = rankClaims(listClaims(profile), job);
  const fundamentals = pickFundamentals(profile, config.difficulty, job);
  const projects = groupProjects(claims);
  const used = new Set<string>();
  const nodes: QuestionNode[] = [];
  const count = (kind: QuestionKind) => nodes.filter((n) => n.kind === kind).length;

  for (const planned of planKinds(config.roundType, config.durationMin)) {
    const id = `q${nodes.length + 1}`;
    if (planned === 'fundamentals') {
      const next = fundamentals[count('fundamentals')];
      if (next) {
        nodes.push(buildFundamentalsNode(id, next));
        continue;
      }
    }
    if (planned === 'project_deep_dive') {
      const nth = count('project_deep_dive');
      const project = projects[nth % projects.length];
      const stage = Math.floor(nth / projects.length);
      if (project && stage < DEEP_DIVES.length) {
        const claim = project[stage % project.length]!;
        used.add(`${planned}:${claim.text}`);
        nodes.push(buildDeepDiveNode(id, claim, stage));
        continue;
      }
    }
    // With no skills or projects left to use, ask about a decision instead.
    const wanted: ClaimKind[] = planned === 'fundamentals' || planned === 'project_deep_dive' ? ['technical', 'experience'] : [planned, 'technical', 'experience'];
    for (const kind of wanted) {
      const claim = claims
        .filter((c) => !used.has(`${kind}:${c.text}`))
        .sort((a, b) => timesUsed(used, a) + misfit(kind, a) - timesUsed(used, b) - misfit(kind, b))[0];
      if (!claim) continue;
      used.add(`${kind}:${claim.text}`);
      nodes.push(buildNode(id, kind, claim, config.difficulty, count(kind)));
      break;
    }
  }
  return nodes;
}

/** Lines grouped by project, best project first. Jobs stand in when there are no projects. */
function groupProjects(ranked: ResumeClaim[]): ResumeClaim[][] {
  const own = ranked.filter((c) => c.source === 'project');
  const groups = new Map<string, ResumeClaim[]>();
  for (const claim of own.length ? own : ranked.filter((c) => topicOf(c.text) && !PEOPLE.test(c.text))) {
    groups.set(claim.context, [...(groups.get(claim.context) ?? []), claim]);
  }
  return [...groups.values()];
}

/** Successive visits to the same project go further in. */
const DEEP_DIVES = [
  {
    ask: 'Walk me through the architecture, from the input coming in to the result going out.',
    vague: ['Which part did you build yourself? What goes into it and what comes out?', 'What data do you store, and why did you store it that way?', 'Pick the most important component. What does it do, step by step?'],
    strong: ['What happens if that fails halfway through?', 'Which step is the slowest, and how do you know?', 'How did you test it, and what did testing miss?'],
    rubric: ['Names the main components and how data moves between them', 'Explains why a key part was designed that way', 'Knows the internals of the part they built'],
  },
  {
    ask: 'What was the hardest technical problem in it, and how did you work out the solution?',
    vague: ['What did you see that told you something was wrong?', 'What did you try first?', 'What exactly did you change to fix it?'],
    strong: ['Why did the other approaches not work?', 'What would make that problem come back?', 'What did the fix cost you elsewhere?'],
    rubric: ['Describes one specific problem', 'Explains how the cause was found', 'Compares the solution with something that did not work'],
  },
  {
    ask: 'If you rebuilt it today, which design decision would you change first, and why?',
    vague: ['What is wrong with it the way it is?', 'What would you use instead?', 'How would you know the new version is better?'],
    strong: ['How would you move to that without breaking what works?', 'What would you lose by changing it?', 'What did you know then that made the first choice reasonable?'],
    rubric: ['Admits a real weakness', 'Proposes a concrete alternative', 'Weighs the cost of changing it'],
  },
];

function buildDeepDiveNode(id: string, claim: ResumeClaim, stage: number): QuestionNode {
  const { ask, vague, strong, rubric } = DEEP_DIVES[stage]!;
  const name = claim.context || 'that work';
  const subject = claim.source === 'project' ? name : `your work as ${withArticle(name)}`;
  return {
    id,
    kind: 'project_deep_dive',
    topic: name.slice(0, 120),
    sourceClaim: claim.text,
    primaryQuestion: `${stage ? 'Coming back to' : 'Let’s go deep on'} ${subject}. ${introduce(claim.text, '')} ${ask}`.slice(0, 500),
    followUpTriggers: { whenVague: vague, whenStrong: strong },
    rubricCriteria: rubric,
  };
}

function buildFundamentalsNode(id: string, item: Fundamental): QuestionNode {
  return {
    id,
    kind: 'fundamentals',
    topic: `${item.skill} fundamentals`.slice(0, 120),
    sourceClaim: item.sourceClaim,
    primaryQuestion: `You list ${item.skill}, so let’s check the basics. ${item.question}`,
    followUpTriggers: { whenVague: ['Can you explain how that works with a small example?'], whenStrong: [item.deeper] },
    rubricCriteria: item.rubric,
  };
}

const timesUsed = (used: Set<string>, claim: ResumeClaim) =>
  [...used].filter((key) => key.endsWith(`:${claim.text}`)).length;

const PEOPLE = /\b(mentor|led|lead|manag|coordinat|organi[sz]|collaborat|team|stakeholder|interns?)/i;

/** Costs as much as two earlier uses, so a fitting line is asked about again before a poor fit. */
function misfit(kind: ClaimKind, claim: ResumeClaim): number {
  if (kind === 'behavioral') return PEOPLE.test(claim.text) ? 0 : 0.5;
  if (kind === 'experience') return 0;
  const technical = topicOf(claim.text) !== null && !PEOPLE.test(claim.text) && !/\btests?\b/i.test(claim.text);
  return technical ? 0 : 2;
}

/** Prefers measurable, technical and detailed lines, while alternating between sources. */
function rankClaims(claims: ResumeClaim[], job: JobMatch | null): ResumeClaim[] {
  const scored = claims
    .map((claim, order) => ({
      claim,
      order,
      score: (claim.hasMetric ? 3 : 0) + (topicOf(claim.text) ? 2 : 0) + (job?.matched.some((s) => mentionsSkill(claim.text, s) || claim.stack.some((t) => mentionsSkill(t, s))) ? 4 : 0) + Math.min(claim.text.split(/\s+/).length / 10, 2),
    }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((s) => s.claim);
  const groups = new Map<string, ResumeClaim[]>();
  for (const claim of scored) groups.set(claim.context, [...(groups.get(claim.context) ?? []), claim]);
  const ranked: ResumeClaim[] = [];
  while (ranked.length < scored.length) {
    for (const group of groups.values()) {
      const next = group.shift();
      if (next) ranked.push(next);
    }
  }
  return ranked;
}

/** Asks about a skill the job wants and the resume lacks, starting from work the candidate has done. */
export function buildGapNode(id: string, skill: string, profile: ResumeProfile, job: JobMatch): QuestionNode | null {
  const claims = rankClaims(listClaims(profile), job).filter((c) => topicOf(c.text));
  const claim = claims[0];
  if (!claim) return null;
  const where = claim.source === 'project' && claim.context ? `your work on ${claim.context}` : `your work${claim.context ? ` as ${withArticle(claim.context)}` : ''}`;
  return {
    id,
    kind: 'technical',
    topic: `${skill} (not on your resume)`,
    sourceClaim: claim.text,
    primaryQuestion: `This role uses ${skill}, which I don't see on your resume. Thinking about ${where}, where could ${skill} have helped, and what would you need to learn first?`,
    followUpTriggers: {
      whenVague: [`What do you already know about ${skill}, even from reading?`, `What have you used that is closest to ${skill}, and how does it differ?`],
      whenStrong: [`When would ${skill} have been the wrong choice there?`],
    },
    rubricCriteria: ['Is honest about not having used it', 'Connects it to something they have built', 'Has a concrete plan to learn it'],
  };
}

function buildNode(id: string, kind: ClaimKind, claim: ResumeClaim, difficulty: Difficulty, nth: number): QuestionNode {
  const topic = topicOf(claim.text) ?? topicOf(claim.stack.join(', '));
  const tech = topic && mentions(claim.text, topic.term) && /^[A-Z]/.test(topic.term) ? topic.term : undefined;
  const place = claim.context ? (claim.source === 'project' ? `On ${claim.context}` : `As ${withArticle(claim.context)}`) : '';
  const intro = introduce(claim.text, place);
  const pick = (options: string[]) => options[nth % options.length]!;

  const content = {
    technical: () => ({
      question: `${intro} ${pick(
        tech
          ? [`Why was ${tech} the right choice there, and what did you give up by using it?`, `Walk me through how that works under the hood, starting with ${tech}.`, 'How does that fail, and how would you notice?']
          : ['Walk me through how that works, step by step.', 'What alternatives did you consider, and why did you reject them?', 'How does that fail, and how would you notice?'],
      )}`,
      vague: ['Take one request or one record and walk me through exactly what happens to it.', `Name one alternative you considered${tech ? ` to ${tech}` : ''} and why you rejected it.`],
      strong: ['What breaks first if the load is ten times higher?', 'What would you change if you built it again today?'],
      rubric: ['Explains the mechanism, not just the tool name', 'Compares at least one alternative and its trade-off', 'Describes a failure mode and how it is detected or handled'],
    }),
    experience: () => ({
      question: `${intro} ${
        claim.hasMetric
          ? pick(['How did you measure that, and which change made the biggest difference?', 'What was the baseline, and how do you know your work caused the change?'])
          : pick(['What was the hardest decision you made yourself, and why?', 'What problem did that solve, and how did you know it worked?'])
      }`,
      vague: ['What did you personally do, as opposed to the team?', claim.hasMetric ? 'Where did that number come from? Tell me what you compared.' : 'What changed for users or the team afterwards? Give me a number if you have one.'],
      strong: ['What did you try that did not work?', 'What was the cost or side effect of that improvement?'],
      rubric: ['Separates personal contribution from the team’s', claim.hasMetric ? 'Explains the baseline and how the number was measured' : 'States a concrete outcome', 'Gives the reason behind a key decision'],
    }),
    behavioral: () => ({
      question: `${intro} ${pick(['Tell me about a time that work went wrong. What did you do?', 'Tell me about a disagreement during that work, and how it was resolved.', 'Tell me about a deadline or trade-off you had to negotiate along the way.'])}`,
      vague: ['Pick one specific moment. What did you say or do?', 'How did it end, and what was the result?'],
      strong: ['What would the other person say about how you handled it?', 'What do you do differently now because of that?'],
      rubric: ['Describes one specific situation', 'Focuses on own actions', 'States the result and what was learned'],
    }),
    system_design: () => ({
      question: `${intro} ${pick(['Suppose traffic grows a hundred times. What breaks first, and how would you redesign it?', 'Suppose it must survive losing a whole region. What would you change?', 'Suppose ten other teams now depend on it. How would you redesign its interface and limits?'])}`,
      vague: ['Start with the components. What talks to what?', 'Which one component is the bottleneck, and how do you know?'],
      strong: ['What consistency guarantee do you lose with that design?', 'How would you migrate to it without downtime?'],
      rubric: ['Identifies the likely bottleneck with a reason', 'Proposes concrete components and data flow', 'Names the trade-off the new design makes'],
    }),
  }[kind]();

  return {
    id,
    kind,
    topic: topic?.label ?? (claim.context || 'Experience').slice(0, 120),
    sourceClaim: claim.text,
    primaryQuestion: content.question.slice(0, 500),
    followUpTriggers: { whenVague: content.vague, whenStrong: content.strong },
    rubricCriteria: [
      ...content.rubric,
      ...(difficulty === 'SENIOR' ? ['Weighs long-term cost and impact on other teams'] : []),
    ],
  };
}

const IRREGULAR = /^(built|led|cut|wrote|ran|made|won|drove|grew|brought|took|set|kept|taught|rebuilt|rewrote|oversaw|spent|sped|split|shrunk|shrank|began|gave|held|met|sent|sold|dealt)$/i;

/** Turns a resume bullet into something an interviewer could say aloud. */
export function introduce(claim: string, place: string): string {
  const words = claim.replace(/[.;,\s]+$/, '').split(/\s+/);
  let spoken = words.slice(0, MAX_SPOKEN_WORDS).join(' ');
  if (words.length > MAX_SPOKEN_WORDS) spoken = spoken.replace(/[,;]?\s+(and|or|with|to|by|for|of|the|a|an|in|on|using|from|while)$/i, '');
  const verb = words[0] ?? '';
  if (IRREGULAR.test(verb) || /^[a-z]{2,}(-[a-z]+)?ed$/i.test(verb)) {
    const said = verb.toLowerCase() + spoken.slice(verb.length);
    return place ? `${place}, you ${said}.` : `You ${said}.`;
  }
  return `${place ? `${place}, your` : 'Your'} resume mentions ${/^[A-Z][a-z]+$/.test(verb) ? verb.toLowerCase() + spoken.slice(verb.length) : spoken}.`;
}

function withArticle(role: string): string {
  // Initials go by sound: an ML engineer, an SDE, a UI developer.
  return /^([aeio]|u(?!I|X|S))/i.test(role) || /^[FHLMNRSX][A-Z]/.test(role) ? `an ${role}` : `a ${role}`;
}
