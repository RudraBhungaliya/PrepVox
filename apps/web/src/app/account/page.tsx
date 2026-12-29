'use client';

import type { ResumeSummary } from '@prepvox/shared';
import Link from 'next/link';
import { useId, useState } from 'react';
import { Button, Choices, ErrorNote, LoadState, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

const load = async () => {
  const [me, resumes] = await Promise.all([api.me(), api.resumes()]);
  return { email: me.email, resumes };
};

export default function AccountPage() {
  const { data, error, reload } = useLoad('account', load);
  return (
    <Page narrow>
      <h1 className="mb-8 text-4xl font-semibold">Account</h1>
      {!data ? (
        <LoadState error={error} reload={reload} label="Loading your account" />
      ) : (
        <div className="space-y-12">
          {data.email ? <SignedIn email={data.email} onChange={reload} /> : <SignIn hasWork={data.resumes.length > 0} onChange={reload} />}
          {data.resumes.length > 0 && <Resumes resumes={data.resumes} onChange={reload} />}
          {(data.email || data.resumes.length > 0) && <DeleteAll needsPassword={data.email !== null} onChange={reload} />}
        </div>
      )}
    </Page>
  );
}

function SignedIn({ email, onChange }: { email: string; onChange: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <section className="space-y-4">
      <p>
        Signed in as <strong>{email}</strong>
      </p>
      <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await api.logout(); onChange(); })}>
        Sign out
      </Button>
      {error && <ErrorNote>{error}</ErrorNote>}
    </section>
  );
}

function SignIn({ hasWork, onChange }: { hasWork: boolean; onChange: () => void }) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();
  const creating = mode === 'register';
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await (creating ? api.register : api.login)({ email, password });
          onChange();
        });
      }}
    >
      <p className="text-muted">
        {hasWork ? 'Your interviews are saved in this browser only. An account keeps them if you clear your cookies or switch devices.' : 'An account keeps your interviews across browsers and devices.'}
      </p>
      <Choices
        legend="What would you like to do?"
        name="mode"
        value={mode}
        onChange={(value) => {
          setMode(value);
          setError(null);
        }}
        options={[
          { value: 'register', label: 'Create an account' },
          { value: 'login', label: 'Sign in' },
        ]}
      />
      <Input label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} />
      <Input label={creating ? 'Password, at least 10 characters' : 'Password'} type="password" autoComplete={creating ? 'new-password' : 'current-password'} minLength={creating ? 10 : 1} value={password} onChange={setPassword} />
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button type="submit" disabled={busy}>
        {creating ? 'Create account' : 'Sign in'}
      </Button>
    </form>
  );
}

function Resumes({ resumes, onChange }: { resumes: ResumeSummary[]; onChange: () => void }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  return (
    <section className="border-line border-t pt-8">
      <h2 className="text-2xl font-semibold">Your resumes</h2>
      <ul className="divide-line mt-4 divide-y">
        {resumes.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <Link href={`/resumes/${r.id}`} className="hover:text-pine">
              {r.fileName} <span className="text-muted">{r.targetRole}</span>
            </Link>
            {confirming === r.id ? (
              <span className="flex flex-wrap items-center gap-3">
                Delete it and its interviews?
                <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await api.deleteResume(r.id); onChange(); })}>
                  Delete
                </Button>
                <Button variant="quiet" onClick={() => setConfirming(null)}>
                  Keep
                </Button>
              </span>
            ) : (
              <Button variant="quiet" aria-label={`Delete ${r.fileName}`} onClick={() => setConfirming(r.id)}>
                Delete
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && <ErrorNote>{error}</ErrorNote>}
    </section>
  );
}

function DeleteAll({ needsPassword, onChange }: { needsPassword: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const label = needsPassword ? 'Delete my account' : 'Delete my data';
  return (
    <section className="border-line border-t pt-8">
      <h2 className="text-2xl font-semibold">{label}</h2>
      <p className="text-muted my-3">This removes your resumes, transcripts and reports for good.</p>
      {!open ? (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {label}
        </Button>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.deleteMe(needsPassword ? password : undefined);
              onChange();
            });
          }}
        >
          {needsPassword && <Input label="Your password, to confirm" type="password" autoComplete="current-password" value={password} onChange={setPassword} />}
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex gap-4">
            <Button type="submit" disabled={busy} className="bg-alert! hover:bg-alert/85!">
              Delete everything
            </Button>
            <Button variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function Input({ label, value, onChange, ...props }: { label: string; value: string; onChange: (value: string) => void; type: string; autoComplete: string; minLength?: number }) {
  const id = useId();
  return (
    <div className="max-w-sm">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <input id={id} required className="field" value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </div>
  );
}
