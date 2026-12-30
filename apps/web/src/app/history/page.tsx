'use client';

import { KIND_LABELS, PRACTICE_DURATION_MIN, PRACTICE_QUESTIONS, ROUND_LABELS, SESSIONS_PER_PAGE, STRONG_FROM, WEAK_BELOW, type ClaimProgress, type Progress, type SessionSummary } from '@prepvox/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ScoreBars } from '@/components/score-bars';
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
          {data.claims.length > 0 && (
            <>
              <StrongAndWeak claims={data.claims} />
              <Averages areas={data.areas} skills={data.skills} />
              <Claims claims={data.claims} />
            </>
          )}
          <Interviews first={data.sessions} onChange={reload} />
        </div>
      )}
    </Page>
  );
}

function Interviews({ first, onChange }: { first: SessionSummary[]; onChange: () => void }) {
  const [sessions, setSessions] = useState(first);
  const [more, setMore] = useState(first.length === SESSIONS_PER_PAGE);
  const { busy, error, run } = useAction();
  const loadMore = () =>
    run(async () => {
      const next = await api.sessions(sessions.at(-1)!.id);
      setSessions([...sessions, ...next]);
      setMore(next.length === SESSIONS_PER_PAGE);
    });
  return (
    <section>
      <h2 className="mb-4 text-2xl font-semibold">Interviews</h2>
      <ul className="divide-line border-line divide-y border-y">
        {sessions.map((session) => (
          <Row key={session.id} session={session} onChange={onChange} />
        ))}
      </ul>
      {error && <ErrorNote>{error}</ErrorNote>}
      {more && (
        <Button variant="quiet" className="mt-2" disabled={busy} onClick={loadMore}>
          Show older interviews
        </Button>
      )}
    </section>
  );
}

/** Fundamentals share a skills line, so the technology says more than the line does. */
const nameOf = (c: ClaimProgress) => (c.kind === 'fundamentals' ? c.topic : c.claim);
const latest = (c: ClaimProgress) => c.scores.at(-1)!;

function StrongAndWeak({ claims }: { claims: ClaimProgress[] }) {
  const strong = claims.filter((c) => latest(c) >= STRONG_FROM).reverse().slice(0, 3);
  const weak = claims.filter((c) => latest(c) < WEAK_BELOW).slice(0, 3);
  const toPractise = Math.min(PRACTICE_QUESTIONS, claims.filter((c) => latest(c) < STRONG_FROM).length);
  return (
    <div className="space-y-8">
      <div className="grid gap-10 sm:grid-cols-2">
        <PointList title="Strong points" items={strong} note={(c) => c.praise} empty={`Nothing has scored ${STRONG_FROM} or more yet. Retry a question below to get there.`} />
        <PointList title="Weak points" items={weak} note={(c) => c.advice} empty={`Nothing is below ${WEAK_BELOW}. Try a harder level or a longer round.`} />
      </div>
      {toPractise > 1 && <PractiseWeakest count={toPractise} />}
    </div>
  );
}

function PractiseWeakest({ count }: { count: number }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Button disabled={busy} onClick={() => run(async () => router.push(`/interview/${(await api.practice()).id}`))}>
          Practise your weakest {count}
        </Button>
        <p className="text-muted">One {PRACTICE_DURATION_MIN}-minute round on the questions you scored lowest on.</p>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

function PointList({ title, items, note, empty }: { title: string; items: ClaimProgress[]; note: (c: ClaimProgress) => string | null; empty: string }) {
  return (
    <section>
      <h2 className="text-2xl font-semibold">{title}</h2>
      {items.length === 0 && <p className="text-muted mt-3">{empty}</p>}
      <ul className="mt-3 space-y-5">
        {items.map((c) => (
          <li key={nameOf(c)}>
            <p className="font-doc leading-relaxed">{nameOf(c)}</p>
            <p className="text-muted mt-1 text-sm">
              {KIND_LABELS[c.kind]}, {latest(c)} out of 100. {note(c)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Averages({ areas, skills }: Pick<Progress, 'areas' | 'skills'>) {
  return (
    <section>
      <h2 className="mb-6 text-2xl font-semibold">Average scores</h2>
      <div className="grid gap-10 sm:grid-cols-2">
        <ScoreBars title="By type of question" rows={areas.map((a) => ({ label: KIND_LABELS[a.kind], hint: a.topics === 1 ? '1 topic' : `${a.topics} topics`, value: a.average }))} />
        {skills && (
          <ScoreBars
            title="By how you answer"
            rows={[
              { label: 'Technical depth', value: skills.technicalDepthScore },
              { label: 'Resume consistency', value: skills.resumeConsistencyScore },
              { label: 'Clarity and structure', value: skills.clarityScore },
              { label: 'Pacing', value: skills.pacingScore },
            ]}
          />
        )}
      </div>
    </section>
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
      <p className="text-muted mt-2">Everything you’ve been asked about, weakest first.</p>
      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      <ul className="divide-line mt-4 divide-y">
        {(all ? claims : claims.slice(0, FIRST_LINES)).map((c) => (
          <li key={nameOf(c)} className="flex items-center justify-between gap-6 py-4">
            <div>
              <p className="font-doc leading-relaxed">{nameOf(c)}</p>
              <p className="text-muted mt-1 text-sm tabular-nums">{c.scores.length > 1 ? `Scores so far: ${c.scores.slice(-5).join(', ')}` : `Scored ${c.scores[0]}`}</p>
            </div>
            <Button variant="secondary" disabled={busy} onClick={() => retry(c)} aria-label={`Practise: ${nameOf(c)}`}>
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

function Row({ session, onChange }: { session: SessionSummary; onChange: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useAction();
  const done = session.status === 'COMPLETED';
  const status = session.overallScore !== null ? `${session.overallScore}/100` : { CREATED: 'Not started', LIVE: 'In progress', COMPLETED: 'View report', FAILED: 'Did not finish' }[session.status];
  return (
    <li className="py-4">
      <div className="flex items-baseline gap-4">
        <Link href={`/${done ? 'report' : 'interview'}/${session.id}`} className="hover:text-pine flex min-w-0 flex-1 items-baseline justify-between gap-4">
          <span>
            <span className="block font-medium">{session.targetRole}</span>
            <span className="text-muted text-sm">
              {session.isDrill ? 'Practice' : ROUND_LABELS[session.roundType]}, {new Date(session.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}
            </span>
          </span>
          <span className="shrink-0 tabular-nums">{status}</span>
        </Link>
        {session.status !== 'LIVE' && !confirming && (
          <Button variant="quiet" className="py-0! text-sm" aria-label={`Delete the ${session.targetRole} interview`} onClick={() => setConfirming(true)}>
            Delete
          </Button>
        )}
      </div>
      {confirming && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          Delete its transcript and scores?
          <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await api.deleteSession(session.id); onChange(); })}>
            Delete
          </Button>
          <Button variant="quiet" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </li>
  );
}
