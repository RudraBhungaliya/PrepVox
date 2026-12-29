'use client';

import { ROUND_LABELS, type ClaimProgress, type SessionSummary } from '@prepvox/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ScoreTrend } from '@/components/score-trend';
import { Button, ButtonLink, ErrorNote, LoadState, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

const load = async () => {
  const [sessions, progress] = await Promise.all([api.sessions(), api.progress()]);
  return { sessions, ...progress };
};
const FIRST_LINES = 5;

export default function ProgressPage() {
  const { data, error, reload } = useLoad('progress', load);
  return (
    <Page narrow>
      <h1 className="mb-8 text-4xl font-semibold">Your progress</h1>
      {!data ? (
        <LoadState error={error} reload={reload} label="Loading your interviews" />
      ) : data.sessions.length === 0 ? (
        <>
          <p className="text-muted mb-5">Interviews you finish will show up here with their scores.</p>
          <ButtonLink href="/start">Start your first interview</ButtonLink>
        </>
      ) : (
        <div className="space-y-14">
          {data.interviews.length > 1 && <ScoreTrend interviews={data.interviews} />}
          {data.claims.length > 0 && <Claims claims={data.claims} />}
          <section>
            <h2 className="mb-4 text-2xl font-semibold">Interviews</h2>
            <ul className="divide-line border-line divide-y border-y">
              {data.sessions.map((session) => (
                <Row key={session.id} session={session} />
              ))}
            </ul>
          </section>
        </div>
      )}
    </Page>
  );
}

function Claims({ claims }: { claims: ClaimProgress[] }) {
  const router = useRouter();
  const [all, setAll] = useState(false);
  const { busy, error, run } = useAction();
  const retry = (c: ClaimProgress) => run(async () => router.push(`/interview/${(await api.createDrill(c.sessionId, c.questionNodeId)).id}`));
  return (
    <section>
      <h2 className="text-2xl font-semibold">How your resume holds up</h2>
      <p className="text-muted mt-2">Each line you’ve been asked about, weakest first.</p>
      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <ul className="divide-line mt-4 divide-y">
        {(all ? claims : claims.slice(0, FIRST_LINES)).map((c) => (
          <li key={c.claim} className="flex items-center justify-between gap-6 py-4">
            <div>
              <p className="font-doc leading-relaxed">{c.claim}</p>
              <p className="text-muted mt-1 text-sm tabular-nums">{c.scores.length > 1 ? `Scores so far: ${c.scores.slice(-5).join(', ')}` : `Scored ${c.scores[0]}`}</p>
            </div>
            <Button variant="secondary" disabled={busy} onClick={() => retry(c)} aria-label={`Practise: ${c.claim}`}>
              Practise
            </Button>
          </li>
        ))}
      </ul>
      {claims.length > FIRST_LINES && (
        <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${claims.length}`}
        </Button>
      )}
    </section>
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
