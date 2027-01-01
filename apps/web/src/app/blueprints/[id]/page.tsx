'use client';

import { DIFFICULTY_LABELS, ROUND_LABELS, type BlueprintDto, type SessionMode } from '@prepvox/shared';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ButtonLink, ErrorNote, LoadState, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

export default function BlueprintPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLoad(id, () => api.blueprint(id));
  return <Page narrow>{data ? <Preview blueprint={data} /> : <LoadState error={error} reload={reload} label="Loading your interview" />}</Page>;
}

function Preview({ blueprint }: { blueprint: BlueprintDto }) {
  const router = useRouter();
  const [revealed, setRevealed] = useState(false);
  const { busy, error, run } = useAction();
  const start = (mode: SessionMode) =>
    run(async () => router.push(`/interview/${(await api.createSession(blueprint.id, mode)).id}`));

  return (
    <>
      <h1 className="text-4xl font-semibold">Your {blueprint.targetRole} interview</h1>
      <p className="text-muted mt-3">
        {ROUND_LABELS[blueprint.roundType]}, {DIFFICULTY_LABELS[blueprint.difficulty].toLowerCase()}, {blueprint.durationMin} minutes
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Button onClick={() => start('VOICE')} disabled={busy}>
          Start with voice
        </Button>
        <Button variant="secondary" onClick={() => start('TEXT_FALLBACK')} disabled={busy}>
          Type my answers
        </Button>
      </div>
      {error && (
        <div className="mt-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {blueprint.jobMatch && (
        <section className="border-line mt-12 grid gap-8 border-t pt-8 sm:grid-cols-2">
          <Skills title="The job wants, and you show" items={blueprint.jobMatch.matched} empty="None of the tools it names are on your resume." />
          <Skills title="The job wants, but we can’t find" items={blueprint.jobMatch.missing} empty="Nothing. Your resume covers every tool it names." />
        </section>
      )}
      {blueprint.jobDescription && (
        <details className="mt-8">
          <summary className="text-pine cursor-pointer font-medium">Job description you pasted</summary>
          <p className="font-doc mt-3 leading-relaxed break-words whitespace-pre-line">{blueprint.jobDescription}</p>
        </details>
      )}

      <div className="border-line mt-12 flex flex-wrap items-baseline justify-between gap-3 border-t pt-8">
        <h2 className="text-2xl font-semibold">Lines you’ll be asked about</h2>
        <Button variant="quiet" className="py-0!" onClick={() => setRevealed(!revealed)} aria-expanded={revealed}>
          {revealed ? 'Hide the questions' : 'Show the questions'}
        </Button>
      </div>
      {!revealed && <p className="text-muted mt-2">The questions stay hidden so your first answers are honest ones.</p>}
      <ol className="mt-6 space-y-7">
        {blueprint.graph.nodes.map((node) => (
          <li key={node.id}>
            <p className="text-muted text-sm">{node.topic}</p>
            <p className="font-doc mt-1 text-lg leading-relaxed">
              <span className="marked">{node.sourceClaim}</span>
            </p>
            {revealed && <p className="mt-2">{node.primaryQuestion}</p>}
          </li>
        ))}
      </ol>
      <div className="mt-10">
        <ButtonLink href={`/resumes/${blueprint.resumeId}`} variant="quiet">
          Change the setup
        </ButtonLink>
      </div>
    </>
  );
}

function Skills({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div>
      <h2 className="font-semibold">{title}</h2>
      <p className="text-muted mt-1">{items.length ? items.join(', ') : empty}</p>
    </div>
  );
}
