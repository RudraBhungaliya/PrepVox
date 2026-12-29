import { QuestionGraph, ResumeProfile } from '@prepvox/shared';
import { createDb } from '../src';

/** Demo data under fixed ids, so running the seed again changes nothing. */
const USER_ID = '00000000-0000-4000-8000-000000000001';
const RESUME_ID = '00000000-0000-4000-8000-000000000002';
const BLUEPRINT_ID = '00000000-0000-4000-8000-000000000003';

const claim = 'Cut checkout p95 latency from 900ms to 210ms by adding a Redis read-through cache';

const profile = ResumeProfile.parse({
  name: 'Maya Demo',
  targetRole: 'Backend Engineer',
  skills: [
    { category: 'Languages', items: [{ name: 'TypeScript', signal: 'used' }] },
    { category: 'Data', items: [{ name: 'Redis', signal: 'demonstrated' }, { name: 'PostgreSQL', signal: 'listed' }] },
  ],
  experiences: [
    { company: 'Northwind', role: 'Software Engineer', duration: '2023 - Present', bullets: [claim], claimedMetrics: [claim] },
  ],
  focusAreas: ['Caching', 'Latency measurement'],
});

const graph = QuestionGraph.parse({
  nodes: [
    {
      id: 'q1',
      topic: 'Redis caching',
      kind: 'technical',
      sourceClaim: claim,
      primaryQuestion: 'You cut checkout p95 from 900 to 210 milliseconds with Redis. How did you keep the cache consistent with the database?',
      followUpTriggers: {
        whenVague: ['Walk me through one request that misses the cache.'],
        whenStrong: ['What happens when a hot key expires under peak traffic?'],
      },
      rubricCriteria: ['Explains the invalidation approach', 'Describes how p95 was measured'],
    },
  ],
});

const url = process.env.DATABASE_URL ?? 'postgresql://prepvox:prepvox@localhost:5432/prepvox';
const db = createDb(url);
try {
  await db.user.upsert({
    where: { id: USER_ID },
    update: {},
    create: { id: USER_ID, email: 'demo@example.com', name: profile.name },
  });
  await db.resume.upsert({
    where: { id: RESUME_ID },
    update: {},
    create: { id: RESUME_ID, userId: USER_ID, fileName: 'demo.txt', rawText: claim, parsedJson: profile, engine: 'rules' },
  });
  await db.interviewBlueprint.upsert({
    where: { id: BLUEPRINT_ID },
    update: {},
    create: {
      id: BLUEPRINT_ID,
      resumeId: RESUME_ID,
      targetRole: 'Backend Engineer',
      roundType: 'TECHNICAL_DEEP_DIVE',
      difficulty: 'MID',
      durationMin: 10,
      focusAreas: profile.focusAreas,
      questionGraphJson: graph,
      engine: 'rules',
    },
  });
  console.log('Seeded the demo user, resume and blueprint.');
} finally {
  await db.$disconnect();
}
