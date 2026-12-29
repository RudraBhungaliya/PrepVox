import { z } from 'zod';

const score = z.number().min(0).max(100).transform(Math.round);
const text = z.string().trim().min(1).max(1200);

export const QuestionFeedback = z.object({
  questionNodeId: z.string(),
  score,
  answerSummary: text,
  /** Short phrases copied from the candidate's answer that the feedback rests on. */
  quotes: z.array(text).max(4).default([]),
  wentWell: z.array(text).max(5),
  missing: z.array(text).max(5),
  /** An outline built from the candidate's own project, not a script to memorise. */
  strongerAnswer: z.array(text).min(1).max(6),
});
export type QuestionFeedback = z.infer<typeof QuestionFeedback>;

export const RetryDrill = z.object({
  questionNodeId: z.string(),
  topic: z.string(),
  goal: text,
});
export type RetryDrill = z.infer<typeof RetryDrill>;

/** One reviewer's judgement of one answer, before the scores are combined. */
export const AnswerReview = QuestionFeedback.omit({ questionNodeId: true, score: true }).extend({
  technicalDepth: score,
  clarity: score,
  resumeConsistency: score,
});
export type AnswerReview = z.infer<typeof AnswerReview>;

export const ReviewSummary = z.object({
  strengths: z.array(text).max(4),
  weakAreas: z.array(text).max(4),
});
export type ReviewSummary = z.infer<typeof ReviewSummary>;

export const answerScore = (r: Pick<AnswerReview, 'technicalDepth' | 'clarity' | 'resumeConsistency'>) =>
  Math.round(r.technicalDepth * 0.45 + r.resumeConsistency * 0.3 + r.clarity * 0.25);

/** The part of the report that comes from judging answers. Pacing and the total are added later. */
export const EvaluationDraft = z.object({
  technicalDepthScore: score,
  clarityScore: score,
  resumeConsistencyScore: score,
  strengths: z.array(text).max(5),
  weakAreas: z.array(text).max(5),
  perQuestionFeedback: z.array(QuestionFeedback).max(12),
});
export type EvaluationDraft = z.infer<typeof EvaluationDraft>;

export const EvaluationReport = z.object({
  id: z.string(),
  sessionId: z.string(),
  overallScore: score,
  technicalDepthScore: score,
  clarityScore: score,
  resumeConsistencyScore: score,
  pacingScore: score,
  strengths: z.array(text),
  weakAreas: z.array(text),
  perQuestionFeedback: z.array(QuestionFeedback),
  retryDrills: z.array(RetryDrill),
  engine: z.enum(['llm', 'rules']),
  createdAt: z.string(),
});
export type EvaluationReport = z.infer<typeof EvaluationReport>;

export const SCORE_WEIGHTS = {
  technicalDepthScore: 0.35,
  resumeConsistencyScore: 0.3,
  clarityScore: 0.2,
  pacingScore: 0.15,
} as const;

export function overallScore(scores: Record<keyof typeof SCORE_WEIGHTS, number>): number {
  const total = Object.entries(SCORE_WEIGHTS).reduce(
    (sum, [key, weight]) => sum + scores[key as keyof typeof SCORE_WEIGHTS] * weight,
    0,
  );
  return Math.round(total);
}

export function readinessLabel(overall: number): string {
  if (overall >= 80) return 'Ready to interview';
  if (overall >= 65) return 'Nearly there';
  if (overall >= 45) return 'Needs focused practice';
  return 'Start with the basics';
}
