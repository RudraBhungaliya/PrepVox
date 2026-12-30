import { createDb } from '@prepvox/db';
import type { ResumeDto } from '@prepvox/shared';
import { buildApp, type Deps } from '../src/app';
import { loadConfig } from '../src/config';
import { createMemoryStore } from '../src/interview/store';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL to a migrated Postgres database to run the API tests.');

export async function testApp(overrides: Partial<Deps> = {}) {
  const config = loadConfig({ DATABASE_URL: url, NODE_ENV: 'test' });
  const db = createDb(url!);
  const app = await buildApp({ config, db, llm: null, voice: null, mailer: null, store: createMemoryStore(), ...overrides });
  app.addHook('onClose', () => db.$disconnect());
  return { app, db };
}

type App = Awaited<ReturnType<typeof testApp>>['app'];

/** Uploads the sample resume as a new guest. */
export async function signedInResume(app: App) {
  const res = await app.inject({ method: 'POST', url: '/resumes', payload: { text: RESUME } });
  const cookie = res.cookies[0]!;
  return { resume: res.json() as ResumeDto, cookies: { [cookie.name]: cookie.value } };
}

export const RESUME = `ASHA RAO
Backend Engineer | asha@example.com | github.com/asha
Bengaluru, India

EXPERIENCE
Software Engineer | Finlytics    Jan 2023 – Present
• Cut checkout API p95 latency from 900ms to 210ms by adding a Redis read-through cache
• Designed a Kafka pipeline that processes 2,000,000 events a day with idempotent consumers, replacing a
nightly batch job
• Mentored two interns and ran weekly design reviews
Software Engineering Intern, Cloudnine    May 2022 - Dec 2022
• Wrote integration tests for the billing service in Node.js

PROJECTS
RideShare Matcher | Go, PostgreSQL, Docker
• Matched riders to drivers with a geohash index and row-level locking
• Sustained 1,200 requests per second in load tests on a single node
DocChat (Python, FastAPI, pgvector)
• Built retrieval over 5,000 documents using embeddings

SKILLS
Languages: Go, TypeScript, Python
Infrastructure: AWS (S3, EC2), Docker, Kafka, Redis, Terraform

EDUCATION
B.Tech in Computer Science, National Institute of Technology    2018 - 2022
`;
