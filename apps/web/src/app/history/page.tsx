'use client';

import { ROUND_LABELS, type SessionSummary } from '@prepvox/shared';
import Link from 'next/link';
import { ButtonLink, LoadState, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useLoad } from '@/lib/hooks';

export default function History() {
  const { data, error, reload } = useLoad('history', api.sessions);
  return (
    <Page narrow>
      <h1 className="mb-8 text-4xl font-semibold">Past interviews</h1>
      {!data ? (
        <LoadState error={error} reload={reload} label="Loading your interviews" />
      ) : data.length === 0 ? (
        <>
          <p className="text-muted mb-5">Interviews you finish will show up here with their scores.</p>
          <ButtonLink href="/start">Start your first interview</ButtonLink>
        </>
      ) : (
        <ul className="divide-line border-line divide-y border-y">
          {data.map((session) => (
            <Row key={session.id} session={session} />
          ))}
        </ul>
      )}
    </Page>
  );
}

function Row({ session }: { session: SessionSummary }) {
  const done = session.status === 'COMPLETED';
  const status = session.overallScore !== null ? `${session.overallScore}/100` : { CREATED: 'Not started', LIVE: 'In progress', COMPLETED: 'View report', FAILED: 'Did not finish' }[session.status];
  return (
    <li>
      <Link href={`/${done ? 'report' : 'interview'}/${session.id}`} className="hover:text-pine flex items-baseline justify-between gap-4 py-4">
        <span>
          <span className="block font-medium">{session.targetRole}</span>
          <span className="text-muted text-sm">
            {session.isDrill ? 'Retry drill' : ROUND_LABELS[session.roundType]}, {new Date(session.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
          </span>
        </span>
        <span className="tabular-nums">{status}</span>
      </Link>
    </li>
  );
}
