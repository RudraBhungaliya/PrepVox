'use client';

import type { ResumeSummary } from '@prepvox/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Choices, ErrorNote, Input, LoadState, Notice, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

const load = async () => {
  const [me, resumes, capabilities] = await Promise.all([api.me(), api.resumes(), api.capabilities()]);
  return { ...me, resumes, canEmail: capabilities.email };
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
          {data.email ? <SignedIn email={data.email} unconfirmed={data.canEmail && !data.verified} onChange={reload} /> : <SignIn hasWork={data.resumes.length > 0} canReset={data.canEmail} onChange={reload} />}
          {data.resumes.length > 0 && <Resumes resumes={data.resumes} onChange={reload} />}
          {data.email && <ChangePassword />}
          {(data.email || data.resumes.length > 0) && <Export />}
          {(data.email || data.resumes.length > 0) && <DeleteAll needsPassword={data.email !== null} onChange={reload} />}
        </div>
      )}
    </Page>
  );
}

function SignedIn({ email, unconfirmed, onChange }: { email: string; unconfirmed: boolean; onChange: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <section className="space-y-4">
      <p>
        Signed in as <strong className="break-words">{email}</strong>
      </p>
      {unconfirmed && <ConfirmEmail />}
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await api.logout(); onChange(); })}>
          Sign out
        </Button>
        <Button variant="quiet" disabled={busy} onClick={() => run(async () => { await api.logout(true); onChange(); })}>
          Sign out of every browser
        </Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </section>
  );
}

function ConfirmEmail() {
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  return (
    <div className="space-y-3">
      <Notice>{sent ? 'A new link is on its way.' : 'Open the link we emailed you to confirm this address, so you can always get back in.'}</Notice>
      {!sent && (
        <Button variant="quiet" className="py-0!" disabled={busy} onClick={() => run(async () => { await api.resendVerification(); setSent(true); })}>
          Send the link again
        </Button>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  return (
    <section className="border-line border-t pt-8">
      <h2 className="text-2xl font-semibold">Password</h2>
      <p className="text-muted my-3">Changing it signs you out of every other browser.</p>
      {done && (
        <div role="status" className="mb-4">
          <Notice>Your password has been changed.</Notice>
        </div>
      )}
      {!open ? (
        <Button variant="secondary" onClick={() => { setOpen(true); setDone(false); }}>
          Change password
        </Button>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.changePassword({ current, password });
              setCurrent('');
              setPassword('');
              setOpen(false);
              setDone(true);
            });
          }}
        >
          <Input label="Current password" type="password" autoComplete="current-password" value={current} onChange={setCurrent} />
          <Input label="New password, at least 10 characters" type="password" autoComplete="new-password" minLength={10} value={password} onChange={setPassword} />
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex gap-4">
            <Button type="submit" disabled={busy}>
              Save password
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

function Export() {
  return (
    <section className="border-line border-t pt-8">
      <h2 className="text-2xl font-semibold">Your data</h2>
      <p className="text-muted my-3">Everything we store about you, as a JSON file: resumes, questions, transcripts and reports.</p>
      <a href="/api/me/export" download className="border-line bg-surface hover:border-pine inline-flex rounded-md border px-5 py-2.5 font-medium transition-colors">
        Download my data
      </a>
    </section>
  );
}

function SignIn({ hasWork, canReset, onChange }: { hasWork: boolean; canReset: boolean; onChange: () => void }) {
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
      <div className="flex flex-wrap items-center gap-6">
        <Button type="submit" disabled={busy}>
          {creating ? 'Create account' : 'Sign in'}
        </Button>
        {!creating && canReset && (
          <Link href="/reset" className="text-pine underline-offset-4 hover:underline">
            Forgot your password?
          </Link>
        )}
      </div>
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
