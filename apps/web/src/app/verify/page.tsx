'use client';

import { ButtonLink, ErrorNote, Page, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useLoad } from '@/lib/hooks';

/** Opened from the link in a confirmation email. The token follows the #, so servers never log it. */
export default function VerifyPage() {
  const { data, error } = useLoad('verify', () => api.verifyEmail(location.hash.slice(1)));
  return (
    <Page narrow>
      <h1 className="mb-6 text-4xl font-semibold">{data ? 'Your email is confirmed' : 'Confirm your email'}</h1>
      {data ? <p className="text-muted mb-6">{data.email} is yours. You can use it to get back in if you forget your password.</p> : error ? <div className="mb-6"><ErrorNote>{error}</ErrorNote></div> : <Spinner label="Checking your link" />}
      {(data || error) && <ButtonLink href="/account">Go to your account</ButtonLink>}
    </Page>
  );
}
