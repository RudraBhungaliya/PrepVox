import { z } from 'zod';

export const SessionStatus = z.enum(['CREATED', 'LIVE', 'COMPLETED', 'FAILED']);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const SessionMode = z.enum(['VOICE', 'TEXT_FALLBACK']);
export type SessionMode = z.infer<typeof SessionMode>;

export const TurnRole = z.enum(['INTERVIEWER', 'CANDIDATE']);
export type TurnRole = z.infer<typeof TurnRole>;

export const AudioMeta = z.object({
  /** How long the candidate spoke, used for pacing. */
  durationMs: z.number().int().nonnegative().max(30 * 60_000),
  provider: z.enum(['deepgram', 'browser']),
});
export type AudioMeta = z.infer<typeof AudioMeta>;

export const TranscriptTurn = z.object({
  id: z.string(),
  role: TurnRole,
  content: z.string(),
  questionNodeId: z.string().nullable(),
  /** Milliseconds since the session went live. */
  timestampMs: z.number().int().nonnegative(),
  audioMeta: AudioMeta.nullable(),
});
export type TranscriptTurn = z.infer<typeof TranscriptTurn>;

const TRANSITIONS: Record<SessionStatus, readonly SessionStatus[]> = {
  CREATED: ['LIVE', 'FAILED'],
  LIVE: ['COMPLETED', 'FAILED'],
  COMPLETED: [],
  FAILED: [],
};

export function canTransition(from: SessionStatus, to: SessionStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuses a session may be in immediately before moving to `to`. */
export function sourcesOf(to: SessionStatus): SessionStatus[] {
  return SessionStatus.options.filter((from) => canTransition(from, to));
}
