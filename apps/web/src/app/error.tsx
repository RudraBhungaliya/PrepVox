'use client';

import { useEffect } from 'react';
import { Button, ButtonLink, Page } from '@/components/ui';

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <Page narrow>
      <h1 className="text-3xl font-semibold">This page stopped working</h1>
      <p className="text-muted my-4">Nothing you’ve saved is lost.</p>
      <div className="flex gap-6">
        <Button onClick={retry}>Try again</Button>
        <ButtonLink href="/history" variant="quiet">
          Go to your progress
        </ButtonLink>
      </div>
    </Page>
  );
}
