import type { FastifyInstance } from 'fastify';
import type { Deps } from '../app';
import type { ReportService } from '../evaluation/evaluate';
import { completeSession, isOverdue } from './lifecycle';

const EVERY_MS = 5 * 60_000;
/** Reports are only retried for interviews this recent, so a report that can never be made is not retried forever. */
const RETRY_REPORTS_FOR_MS = 24 * 60 * 60_000;
const BATCH = 20;

/**
 * Finishes what nobody came back for: closes interviews left open past their time, and writes
 * reports lost to a restart. Without it, both wait until the candidate opens that page again.
 */
export async function sweep({ db, store }: Pick<Deps, 'db' | 'store'>, reports: ReportService): Promise<void> {
  const open = await db.interviewSession.findMany({
    where: { status: 'LIVE' },
    include: { blueprint: { select: { durationMin: true } } },
    orderBy: { startedAt: 'asc' },
    take: 200,
  });
  for (const session of open.filter(isOverdue)) {
    if (await completeSession(db, session)) await store.delete(session.id);
  }
  const unreviewed = await db.interviewSession.findMany({
    where: {
      status: 'COMPLETED',
      report: null,
      endedAt: { gt: new Date(Date.now() - RETRY_REPORTS_FOR_MS) },
      turns: { some: { role: 'CANDIDATE' } },
    },
    select: { id: true },
    orderBy: { endedAt: 'desc' },
    take: BATCH,
  });
  for (const { id } of unreviewed) reports.ensure(id);
}

export function startSweeping(app: FastifyInstance, deps: Deps, reports: ReportService): void {
  const run = () => sweep(deps, reports).catch((err: unknown) => app.log.error({ err }, 'sweep failed'));
  const timer = setInterval(run, EVERY_MS);
  app.addHook('onReady', async () => void run());
  app.addHook('onClose', async () => clearInterval(timer));
}
