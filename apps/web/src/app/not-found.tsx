import { ButtonLink, Page } from '@/components/ui';

export default function NotFound() {
  return (
    <Page narrow>
      <h1 className="text-3xl font-semibold">There’s nothing at this address</h1>
      <p className="text-muted my-4">The link may be incomplete.</p>
      <ButtonLink href="/start">Start an interview</ButtonLink>
    </Page>
  );
}
