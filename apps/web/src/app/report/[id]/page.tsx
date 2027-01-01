'use client';

import {
  ROUND_LABELS,
  readinessLabel,
  reportToMarkdown,
  type EvaluationReport,
  type QuestionFeedback,
  type QuestionNode,
  type ReportState,
  type SessionDto,
} from '@prepvox/shared';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, ButtonLink, ErrorNote, LoadState, Notice, Page, Spinner } from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

const POLL_MS = 1500;
const GIVE_UP_AFTER_MS = 120_000;

export default function ReportPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLoad(id, () => api.session(id));
  return <Page>{data ? data.status === 'CREATED' || data.status === 'LIVE' ? <Unfinished session={data} /> : <Report session={data} /> : <LoadState error={error} reload={reload} label="Loading your report" />}</Page>;
}

function Unfinished({ session }: { session: SessionDto }) {
  return (
    <>
      <h1 className="text-4xl font-semibold">This interview isn’t finished</h1>
      <p className="text-muted my-5">Your report is written once it ends.</p>
      <ButtonLink href={`/interview/${session.id}`}>{session.status === 'LIVE' ? 'Rejoin the interview' : 'Go to the interview'}</ButtonLink>
    </>
  );
}

function Report({ session }: { session: SessionDto }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReportState>({ state: 'pending' });
  const [error, setError] = useState<string | null>(null);
  const [rescored, setRescored] = useState(false);

  useEffect(() => {
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    let current = true;
    setError(null);
    const poll = async () => {
      try {
        const next = await api.report(session.id);
        if (!current) return;
        setState(next);
        if (next.state !== 'pending') return;
        if (Date.now() - startedAt > GIVE_UP_AFTER_MS) return setError('Your report is taking longer than it should. Your answers are saved, so you can try again.');
        timer = setTimeout(poll, POLL_MS);
      } catch (err) {
        if (current) setError(messageOf(err));
      }
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [session.id, attempt]);

  if (error) return <LoadState error={error} reload={() => setAttempt((n) => n + 1)} label="" />;
  if (state.state === 'pending') return <Spinner label="Reviewing your answers" />;
  if (state.state === 'no_answers') {
    return (
      <>
        <h1 className="text-4xl font-semibold">Nothing to review yet</h1>
        <p className="text-muted my-5">This interview ended before you answered a question.</p>
        <ButtonLink href={`/blueprints/${session.blueprint.id}`}>Try it again</ButtonLink>
      </>
    );
  }
  const rescore = async () => {
    await api.rescore(session.id);
    setRescored(true);
    setState({ state: 'pending' });
    setAttempt((n) => n + 1);
  };
  return <Results session={session} report={state.report} rescore={rescore} rescored={rescored} />;
}

type ResultsProps = { session: SessionDto; report: EvaluationReport; rescore: () => Promise<void>; rescored: boolean };

function Results({ session, report, rescore, rescored }: ResultsProps) {
  const router = useRouter();
  const { blueprint } = session;
  const { busy, error, run } = useAction();
  const drill = (questionNodeId: string) =>
    run(async () => router.push(`/interview/${(await api.createDrill(session.id, questionNodeId)).id}`));
  const download = () => {
    const url = URL.createObjectURL(new Blob([reportToMarkdown(report, blueprint)], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `prepvox-report-${report.createdAt.slice(0, 10)}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <h1 className="text-4xl font-semibold">{readinessLabel(report.overallScore)}</h1>
          <p className="text-muted mt-3">
            {blueprint.isDrill ? 'Practice' : ROUND_LABELS[blueprint.roundType]} for {blueprint.targetRole}
          </p>
          <p className="mt-6 text-7xl font-semibold tracking-tight tabular-nums">
            {report.overallScore}
            <span className="text-muted text-2xl font-normal tracking-normal"> out of 100</span>
          </p>
          {session.parentSessionId && <Improvement parentId={session.parentSessionId} feedback={report.perQuestionFeedback[0]} />}
          <div className="mt-8 flex flex-wrap items-center gap-6">
            <Button variant="secondary" onClick={download}>
              Download as Markdown
            </Button>
            {!blueprint.isDrill && (
              <ButtonLink variant="quiet" href={`/blueprints/${blueprint.id}`}>
                Take this interview again
              </ButtonLink>
            )}
            {session.parentSessionId && (
              <ButtonLink variant="quiet" href={`/report/${session.parentSessionId}`}>
                Back to the full report
              </ButtonLink>
            )}
          </div>
        </div>
        <dl className="space-y-5 self-end">
          <Score label="Technical depth" hint="Reasons, trade-offs and failure modes" value={report.technicalDepthScore} />
          <Score label="Resume consistency" hint="How well you backed up what you claimed" value={report.resumeConsistencyScore} />
          <Score label="Clarity and structure" hint="Situation, action and result" value={report.clarityScore} />
          <Score label="Pacing" hint="Answer length and speaking speed" value={report.pacingScore} />
        </dl>
      </div>
      {report.engine === 'rules' && (
        <div className="mt-8">
          <RulesNotice rescore={rescore} rescored={rescored} />
        </div>
      )}

      <div className="border-line mt-12 grid gap-10 border-t pt-10 md:grid-cols-2">
        <Points title="Strengths" items={report.strengths} empty="No clear strengths stood out this time." />
        <Points title="Work on next" items={report.weakAreas} empty="No major gaps. Try a harder level." />
      </div>

      {report.retryDrills.length > 0 && (
        <section className="border-line mt-12 border-t pt-10">
          <h2 className="text-2xl font-semibold">Retry a question</h2>
          <p className="text-muted mt-2">Each one is a five-minute interview on a single question.</p>
          {error && (
            <div className="mt-4">
              <ErrorNote>{error}</ErrorNote>
            </div>
          )}
          <ul className="divide-line mt-4 divide-y">
            {report.retryDrills.map((d) => (
              <li key={d.questionNodeId} className="flex flex-wrap items-center justify-between gap-4 py-4">
                <div className="max-w-xl">
                  <p className="font-medium">{d.topic}</p>
                  <p className="text-muted">{d.goal}</p>
                </div>
                <Button disabled={busy} onClick={() => drill(d.questionNodeId)} aria-label={`Retry the ${d.topic} question`}>
                  Retry
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="border-line mt-12 border-t pt-10">
        <h2 className="text-2xl font-semibold">Question by question</h2>
        <div className="mt-6 space-y-14">
          {report.perQuestionFeedback.map((f) => (
            <Question key={f.questionNodeId} feedback={f} node={blueprint.graph.nodes.find((n) => n.id === f.questionNodeId)} />
          ))}
        </div>
      </section>

      <details className="border-line mt-12 border-t pt-10">
        <summary className="cursor-pointer text-2xl font-semibold">Full transcript</summary>
        <ol className="mt-6 max-w-3xl space-y-5">
          {session.transcript.map((t) => (
            <li key={t.id}>
              <span className="text-muted block text-sm">{t.role === 'CANDIDATE' ? 'You' : 'Interviewer'}</span>
              <span className="break-words">{t.content}</span>
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}

/** Explains a report written without a model, and offers an AI review when there is one. */
function RulesNotice({ rescore, rescored }: Pick<ResultsProps, 'rescore' | 'rescored'>) {
  const { data } = useLoad('capabilities', api.capabilities);
  const { busy, error, run } = useAction();
  return (
    <div className="space-y-4">
      <Notice>
        These scores come from signals in your wording, not an AI review. Treat them as a rough guide.
        {data && !data.llm && ' Add an LLM key to get detailed feedback.'}
        {rescored && ' The AI reviewer was not available just now, so try again later.'}
      </Notice>
      {data?.llm && (
        <Button variant="secondary" disabled={busy} onClick={() => run(rescore)}>
          Review again with AI
        </Button>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

/** Compares a drill with the attempt it came from. */
function Improvement({ parentId, feedback }: { parentId: string; feedback: QuestionFeedback | undefined }) {
  const { data } = useLoad(parentId, () => api.report(parentId));
  if (!feedback || data?.state !== 'ready') return null;
  const before = data.report.perQuestionFeedback.find((f) => f.questionNodeId === feedback.questionNodeId)?.score;
  if (before === undefined) return null;
  const change = feedback.score - before;
  return (
    <p className="mt-4 font-medium">
      {change > 0 ? `Your answer went up ${change} points` : change < 0 ? `Your answer went down ${-change} points` : 'Your answer scored the same'}, from {before} to {feedback.score}.
    </p>
  );
}

function Score({ label, hint, value }: { label: string; hint: string; value: number }) {
  return (
    <div>
      <dt className="flex items-baseline justify-between gap-4">
        <span>
          <span className="font-medium">{label}</span> <span className="text-muted block text-sm sm:inline">{hint}</span>
        </span>
      </dt>
      <dd className="mt-1.5 flex items-center gap-4">
        <span aria-hidden className="bg-line h-2 flex-1 overflow-hidden rounded-full">
          <span className="bg-pine block h-full rounded-full" style={{ width: `${value}%` }} />
        </span>
        <span className="w-8 text-right font-medium tabular-nums">{value}</span>
      </dd>
    </div>
  );
}

function Points({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <section>
      <h2 className="text-2xl font-semibold">{title}</h2>
      {items.length ? (
        <ul className="mt-4 list-disc space-y-2 pl-5">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : (
        <p className="text-muted mt-4">{empty}</p>
      )}
    </section>
  );
}

function Question({ feedback, node }: { feedback: QuestionFeedback; node: QuestionNode | undefined }) {
  return (
    <article className="grid gap-6 lg:grid-cols-2 lg:gap-16">
      <div>
        <p className="text-muted text-sm">
          {node?.topic}, {feedback.score} out of 100
        </p>
        <h3 className="mt-1 text-xl leading-snug font-semibold">{node?.primaryQuestion}</h3>
        {node && (
          <p className="font-doc mt-4 leading-relaxed">
            <span className="marked">{node.sourceClaim}</span>
          </p>
        )}
        <h4 className="mt-5 font-medium">Your answer</h4>
        <p className="text-muted mt-1 break-words">{feedback.answerSummary}</p>
        {feedback.quotes.length > 0 && (
          <>
            <h4 className="mt-5 font-medium">In your words</h4>
            {feedback.quotes.map((quote) => (
              <blockquote key={quote} className="font-doc border-line mt-2 border-l-2 pl-4">
                “{quote}”
              </blockquote>
            ))}
          </>
        )}
      </div>
      <div className="space-y-5">
        {feedback.wentWell.length > 0 && <Bullets title="What went well" items={feedback.wentWell} />}
        {feedback.missing.length > 0 && <Bullets title="What was missing" items={feedback.missing} />}
        <div className="bg-surface border-line rounded-lg border p-5">
          <h4 className="font-medium">A stronger answer</h4>
          <ol className="mt-2 list-decimal space-y-2 pl-5">
            {feedback.strongerAnswer.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      </div>
    </article>
  );
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h4 className="font-medium">{title}</h4>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
