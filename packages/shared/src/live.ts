import { z } from 'zod';
import { AudioMeta, SessionMode, TranscriptTurn } from './session';

export const InterviewerState = z.enum(['LISTENING', 'THINKING', 'SPEAKING']);
export type InterviewerState = z.infer<typeof InterviewerState>;

export const ClientMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('candidate_turn'),
    /** Client-generated, so a resend after a dropped connection is not recorded twice. */
    id: z.uuid(),
    text: z.string().trim().min(1).max(6000),
    audioMeta: AudioMeta.nullable(),
  }),
  z.object({ type: z.literal('set_mode'), mode: SessionMode }),
  z.object({ type: z.literal('end') }),
  z.object({ type: z.literal('ping') }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    transcript: z.array(TranscriptTurn),
    remainingMs: z.number(),
  }),
  z.object({ type: z.literal('thinking') }),
  z.object({ type: z.literal('interviewer_delta'), turnId: z.string(), text: z.string() }),
  z.object({
    type: z.literal('turn'),
    turn: TranscriptTurn,
    remainingMs: z.number(),
    /** Set on the interviewer's closing line: the client ends once it has been spoken. */
    final: z.boolean(),
  }),
  z.object({ type: z.literal('ended') }),
  z.object({
    type: z.literal('error'),
    message: z.string(),
    /** False means reconnecting will not help. */
    recoverable: z.boolean(),
  }),
  z.object({ type: z.literal('pong') }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
