'use client';

import type { Capabilities, SessionDto } from '@prepvox/shared';
import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { InterviewRoom } from '@/components/interview-room';
import { LoadState, Page } from '@/components/ui';
import { api } from '@/lib/api';
import { useLoad } from '@/lib/hooks';

const load = async (id: string): Promise<{ session: SessionDto; capabilities: Capabilities }> => {
  const [session, capabilities] = await Promise.all([api.session(id), api.capabilities()]);
  return { session, capabilities };
};

export default function InterviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, error, reload } = useLoad(id, () => load(id));
  const over = data !== null && data.session.status !== 'CREATED' && data.session.status !== 'LIVE';
  useEffect(() => {
    if (over) router.replace(`/report/${id}`);
  }, [over, id, router]);

  if (data && !over) return <InterviewRoom key={id} {...data} />;
  return (
    <Page narrow>
      <LoadState error={error} reload={reload} label="Setting up your interview" />
    </Page>
  );
}
