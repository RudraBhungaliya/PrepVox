'use client';

import { DIFFICULTY_LABELS, Difficulty, ROUND_LABELS, RoundType, type DurationMin, type ResumeDto } from '@prepvox/shared';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { Field, ProfileEditor } from '@/components/profile-editor';
import { Button, Choices, ErrorNote, LoadState, Notice, Page, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';
import { fromForm, toForm } from '@/lib/profile-form';

const DURATION_OPTIONS: { value: DurationMin; label: string }[] = [
  { value: 10, label: '10 min, quick drill' },
  { value: 20, label: '20 min, standard' },
  { value: 30, label: '30 min, full screen' },
];

export default function ResumePage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLoad(id, () => api.resume(id));
  return <Page narrow>{data ? <Setup resume={data} /> : <LoadState error={error} reload={reload} label="Loading your profile" />}</Page>;
}

function Setup({ resume }: { resume: ResumeDto }) {
  const router = useRouter();
  const [form, setForm] = useState(() => toForm(resume.profile));
  const [roundType, setRoundType] = useState<RoundType>('MIXED');
  const [difficulty, setDifficulty] = useState<Difficulty>(/intern|student/i.test(resume.profile.experiences[0]?.role ?? 'student') ? 'NEW_GRAD' : 'MID');
  const [durationMin, setDurationMin] = useState<DurationMin>(20);
  const [jobDescription, setJobDescription] = useState('');
  const { busy, error, run } = useAction();

  const build = () =>
    run(async () => {
      await api.saveProfile(resume.id, fromForm(form));
      const blueprint = await api.createBlueprint(resume.id, { targetRole: form.targetRole, roundType, difficulty, durationMin, jobDescription });
      router.push(`/blueprints/${blueprint.id}`);
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void build();
      }}
    >
      <h1 className="text-4xl font-semibold">Check what we read</h1>
      <p className="text-muted mt-3 mb-6">Every question comes from these lines, so fix anything that’s wrong or missing.</p>
      {resume.engine === 'rules' && (
        <div className="mb-8">
          <Notice>This was read without an AI model, so look closely at how jobs and projects were split.</Notice>
        </div>
      )}
      <ProfileEditor form={form} onChange={setForm} />

      <section className="border-line mt-12 space-y-8 border-t pt-10">
        <h2 className="text-3xl font-semibold">Set up the interview</h2>
        <Field label="Role you’re interviewing for" value={form.targetRole} onChange={(targetRole) => setForm({ ...form, targetRole })} />
        <div>
          <Field multiline label="Job description (optional)" value={jobDescription} onChange={setJobDescription} />
          <p className="text-muted mt-1 text-sm">Paste it to focus on what the job asks for. Rounds of 20 minutes or more also ask about a skill you’re missing.</p>
        </div>
        <Choices legend="Round" name="round" value={roundType} onChange={setRoundType} options={RoundType.options.map((value) => ({ value, label: ROUND_LABELS[value] }))} />
        <Choices legend="Level" name="level" value={difficulty} onChange={setDifficulty} options={Difficulty.options.map((value) => ({ value, label: DIFFICULTY_LABELS[value] }))} />
        <Choices legend="Length" name="length" value={durationMin} onChange={setDurationMin} options={DURATION_OPTIONS} />
        {error && <ErrorNote>{error}</ErrorNote>}
        {busy ? <Spinner label="Writing questions from your resume" /> : <Button type="submit">Build my interview</Button>}
      </section>
    </form>
  );
}
