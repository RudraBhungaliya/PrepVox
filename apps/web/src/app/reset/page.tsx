'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ButtonLink, ErrorNote, Input, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';

/** Asks for a reset link, or takes a new password when opened from one. */
export default function ResetPage() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setToken(location.hash.slice(1));
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  return (
    <Page narrow>
      <h1 className="mb-8 text-4xl font-semibold">Choose a new password</h1>
      {token === null ? null : token ? <Choose token={token} onExpired={() => { location.hash = ''; }} /> : <Ask />}
    </Page>
  );
}

function Ask() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useAction();
  if (sent) {
    return (
      <div role="status" className="space-y-4">
        <p>If there is an account for {email}, a link is on its way. It works once, for 30 minutes.</p>
        <p className="text-muted">Nothing after a few minutes? Check your spam folder, and that this is the email you signed up with.</p>
        <Button variant="secondary" onClick={() => setSent(false)}>
          Use another email
        </Button>
      </div>
    );
  }
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await api.forgotPassword(email);
          setSent(true);
        });
      }}
    >
      <p className="text-muted">Enter the email on your account and we’ll send you a link.</p>
      <Input label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} />
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap items-center gap-6">
        <Button type="submit" disabled={busy}>
          Send the link
        </Button>
        <ButtonLink href="/account" variant="quiet">
          Back to sign in
        </ButtonLink>
      </div>
    </form>
  );
}

function Choose({ token, onExpired }: { token: string; onExpired: () => void }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await api.resetPassword({ token, password });
          router.replace('/account');
        });
      }}
    >
      <p className="text-muted">You’ll be signed in here, and signed out everywhere else.</p>
      <Input label="New password, at least 10 characters" type="password" autoComplete="new-password" minLength={10} value={password} onChange={setPassword} />
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap items-center gap-6">
        <Button type="submit" disabled={busy}>
          Save password
        </Button>
        {error && (
          <Button variant="quiet" onClick={onExpired}>
            Send me a new link
          </Button>
        )}
      </div>
    </form>
  );
}
