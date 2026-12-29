import { z } from 'zod';
import { MAX_JOB_CHARS } from './job';

export const RoundType = z.enum([
  'TECHNICAL_DEEP_DIVE',
  'PROJECT_EXPERIENCE',
  'BEHAVIORAL_SYSTEM_DESIGN',
  'MIXED',
]);
export type RoundType = z.infer<typeof RoundType>;
export const ROUND_LABELS: Record<RoundType, string> = {
  TECHNICAL_DEEP_DIVE: 'Technical deep dive',
  PROJECT_EXPERIENCE: 'Project and experience screen',
  BEHAVIORAL_SYSTEM_DESIGN: 'Behavioral and system design',
  MIXED: 'Mixed AI screen',
};

export const Difficulty = z.enum(['NEW_GRAD', 'MID', 'SENIOR']);
export type Difficulty = z.infer<typeof Difficulty>;
export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  NEW_GRAD: 'Intern / new grad',
  MID: 'Mid-level',
  SENIOR: 'Senior',
};

/** Durations a user can pick. Retry drills use their own, shorter length. */
export const DURATIONS = [10, 20, 30] as const;
export const DurationMin = z.union([z.literal(10), z.literal(20), z.literal(30)]);
export type DurationMin = z.infer<typeof DurationMin>;
export const DRILL_DURATION_MIN = 5;
export const QUESTION_COUNT: Record<DurationMin, number> = { 10: 4, 20: 7, 30: 10 };

export const QuestionKind = z.enum(['technical', 'experience', 'behavioral', 'system_design']);
export type QuestionKind = z.infer<typeof QuestionKind>;

export const QuestionNode = z.object({
  id: z.string().min(1).max(40),
  topic: z.string().trim().min(1).max(120),
  kind: QuestionKind,
  /** Exact line from the resume this question tests. */
  sourceClaim: z.string().trim().min(1).max(600),
  primaryQuestion: z.string().trim().min(10).max(500),
  followUpTriggers: z.object({
    whenVague: z.array(z.string().trim().min(1).max(300)).min(1).max(4),
    whenStrong: z.array(z.string().trim().min(1).max(300)).min(1).max(4),
  }),
  rubricCriteria: z.array(z.string().trim().min(1).max(300)).min(2).max(6),
});
export type QuestionNode = z.infer<typeof QuestionNode>;

export const QuestionGraph = z.object({ nodes: z.array(QuestionNode).min(1).max(12) });
export type QuestionGraph = z.infer<typeof QuestionGraph>;

/** A critic's verdict on drafted questions. */
export const QuestionCritique = z.object({
  verdicts: z.array(
    z.object({ id: z.string(), keep: z.boolean(), problem: z.string().trim().max(300).default('') }),
  ).max(12),
});
export type QuestionCritique = z.infer<typeof QuestionCritique>;

export const BlueprintConfig = z.object({
  targetRole: z.string().trim().min(2, 'Enter a target role').max(120),
  roundType: RoundType,
  difficulty: Difficulty,
  durationMin: DurationMin,
  jobDescription: z.string().trim().max(MAX_JOB_CHARS, `Keep the job description under ${MAX_JOB_CHARS} characters`).optional(),
});
export type BlueprintConfig = z.infer<typeof BlueprintConfig>;
