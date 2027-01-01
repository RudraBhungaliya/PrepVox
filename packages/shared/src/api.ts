import { z } from 'zod';
import { Difficulty, QuestionGraph, QuestionKind, RoundType } from './blueprint';
import { JobMatch } from './job';
import { EvaluationReport } from './evaluation';
import { ResumeProfile } from './resume';
import { SessionMode, SessionStatus, TranscriptTurn } from './session';

export const Engine = z.enum(['llm', 'rules']);
export type Engine = z.infer<typeof Engine>;

export const Capabilities = z.object({
  llm: z.boolean(),
  stt: z.enum(['deepgram', 'browser']),
  tts: z.enum(['deepgram', 'browser']),
  /** Whether the server can send links to reset a password or confirm an address. */
  email: z.boolean(),
});
export type Capabilities = z.infer<typeof Capabilities>;

export const ResumeDto = z.object({
  id: z.string(),
  fileName: z.string(),
  profile: ResumeProfile,
  engine: Engine,
  createdAt: z.string(),
});
export type ResumeDto = z.infer<typeof ResumeDto>;

export const BlueprintDto = z.object({
  id: z.string(),
  resumeId: z.string(),
  targetRole: z.string(),
  roundType: RoundType,
  difficulty: Difficulty,
  durationMin: z.number(),
  focusAreas: z.array(z.string()),
  graph: QuestionGraph,
  engine: Engine,
  isDrill: z.boolean(),
  jobDescription: z.string().nullable(),
  jobMatch: JobMatch.nullable(),
  createdAt: z.string(),
});
export type BlueprintDto = z.infer<typeof BlueprintDto>;

export const SessionDto = z.object({
  id: z.string(),
  blueprint: BlueprintDto,
  status: SessionStatus,
  mode: SessionMode,
  parentSessionId: z.string().nullable(),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  durationSec: z.number().nullable(),
  transcript: z.array(TranscriptTurn),
  createdAt: z.string(),
});
export type SessionDto = z.infer<typeof SessionDto>;

export const SESSIONS_PER_PAGE = 50;
export const SessionSummary = z.object({
  id: z.string(),
  targetRole: z.string(),
  roundType: RoundType,
  isDrill: z.boolean(),
  status: SessionStatus,
  overallScore: z.number().nullable(),
  createdAt: z.string(),
});
export type SessionSummary = z.infer<typeof SessionSummary>;

export const ApiErrorBody = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const ReportState = z.discriminatedUnion('state', [
  z.object({ state: z.literal('ready'), report: EvaluationReport }),
  z.object({ state: z.literal('pending') }),
  /** The interview ended before the candidate said anything. */
  z.object({ state: z.literal('no_answers') }),
]);
export type ReportState = z.infer<typeof ReportState>;

/** Scores at or above this are strong points; those below WEAK_BELOW are weak points. */
export const STRONG_FROM = 70;
export const WEAK_BELOW = 60;

/** How one resume line, or one technology's fundamentals, has held up each time it was asked about. */
export const ClaimProgress = z.object({
  claim: z.string(),
  topic: z.string(),
  kind: QuestionKind,
  /** From the latest feedback: the best thing about the answer, and the main thing missing. */
  praise: z.string().nullable(),
  advice: z.string().nullable(),
  /** Scores in the order they were earned. */
  scores: z.array(z.number()).min(1),
  /** The latest session that asked about it, so it can be retried from there. */
  sessionId: z.string(),
  questionNodeId: z.string(),
});
export type ClaimProgress = z.infer<typeof ClaimProgress>;

export const Progress = z.object({
  /** Full interviews only, oldest first. Drills are left out so the trend compares like with like. */
  interviews: z.array(z.object({ sessionId: z.string(), targetRole: z.string(), overallScore: z.number(), createdAt: z.string() })),
  /** Average score for each type of question, using the latest attempt at each. */
  areas: z.array(z.object({ kind: QuestionKind, average: z.number(), topics: z.number() })),
  /** Average of each report score over full interviews. Null before the first one. */
  skills: z
    .object({ technicalDepthScore: z.number(), resumeConsistencyScore: z.number(), clarityScore: z.number(), pacingScore: z.number() })
    .nullable(),
  /** Weakest latest score first. */
  claims: z.array(ClaimProgress),
});
export type Progress = z.infer<typeof Progress>;

export const Credentials = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address')),
  password: z.string().min(10, 'Use at least 10 characters').max(200),
});
export type Credentials = z.infer<typeof Credentials>;

export const NewPassword = z.object({ current: z.string().max(200), password: Credentials.shape.password });
export type NewPassword = z.infer<typeof NewPassword>;

export const PasswordReset = z.object({ token: z.string().max(300), password: Credentials.shape.password });
export type PasswordReset = z.infer<typeof PasswordReset>;

/** `email` is null for a guest. */
export const Me = z.object({ email: z.string().nullable(), verified: z.boolean() });
export type Me = z.infer<typeof Me>;

export const ResumeSummary = z.object({ id: z.string(), fileName: z.string(), targetRole: z.string(), createdAt: z.string() });
export type ResumeSummary = z.infer<typeof ResumeSummary>;
