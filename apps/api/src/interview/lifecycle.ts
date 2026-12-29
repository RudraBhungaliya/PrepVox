import type { PrismaClient } from '@prepvox/db';
import { AudioMeta, sourcesOf, type SessionStatus, type TranscriptTurn } from '@prepvox/shared';
import type { TranscriptTurnRow } from '@prepvox/db';

/** Extra time after the planned end before a session is closed for the candidate. */
export const GRACE_MS = 60_000;

type Timed = { id: string; status: SessionStatus; startedAt: Date | null; blueprint: { durationMin: number } };

export const plannedEnd = (s: Timed) => (s.startedAt?.getTime() ?? Date.now()) + s.blueprint.durationMin * 60_000;

/**
 * Moves a session to a new status only if the state machine allows it from its current one.
 * The check and the write are one statement, so concurrent requests cannot both succeed.
 */
async function transition(db: PrismaClient, id: string, to: SessionStatus, data: object): Promise<boolean> {
  const { count } = await db.interviewSession.updateMany({
    where: { id, status: { in: sourcesOf(to) } },
    data: { status: to, ...data },
  });
  return count === 1;
}

export const goLive = (db: PrismaClient, id: string, startedAt: Date) => transition(db, id, 'LIVE', { startedAt });

export async function completeSession(db: PrismaClient, session: Timed): Promise<boolean> {
  const end = Math.min(Date.now(), plannedEnd(session) + GRACE_MS);
  const started = session.startedAt?.getTime() ?? end;
  return transition(db, session.id, 'COMPLETED', {
    endedAt: new Date(end),
    durationSec: Math.max(0, Math.round((end - started) / 1000)),
  });
}

/** True for a session the candidate walked away from without ending. */
export const isOverdue = (s: Timed) => s.status === 'LIVE' && Date.now() > plannedEnd(s) + GRACE_MS;

export function toTurn(row: TranscriptTurnRow): TranscriptTurn {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    questionNodeId: row.questionNodeId,
    timestampMs: row.timestampMs,
    audioMeta: AudioMeta.nullable().parse(row.audioMetaJson),
  };
}
