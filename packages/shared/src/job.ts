import { z } from 'zod';
import { listClaims, mentions, type ResumeProfile } from './resume';

export const MAX_JOB_CHARS = 8000;

/** Technologies and tools named in a job description. */
export const JobSkills = z.object({ skills: z.array(z.string().trim().min(1).max(60)).max(25) });

export const JobMatch = z.object({
  /** Asked for by the job and backed by the resume. */
  matched: z.array(z.string()),
  /** Asked for by the job but nowhere on the resume. */
  missing: z.array(z.string()),
});
export type JobMatch = z.infer<typeof JobMatch>;

const ALIASES = [
  ['PostgreSQL', 'Postgres'],
  ['Kubernetes', 'K8s'],
  ['Node.js', 'NodeJS', 'Node'],
  ['React', 'React.js', 'ReactJS'],
  ['Next.js', 'NextJS'],
  ['JavaScript', 'JS'],
  ['TypeScript', 'TS'],
  ['Go', 'Golang'],
  ['AWS', 'Amazon Web Services'],
  ['GCP', 'Google Cloud'],
  ['MongoDB', 'Mongo'],
  ['CI/CD', 'GitHub Actions', 'Jenkins'],
];

const namesFor = (skill: string) =>
  ALIASES.find((group) => group.some((n) => n.toLowerCase() === skill.toLowerCase())) ?? [skill];

export const mentionsSkill = (text: string, skill: string) => namesFor(skill).some((name) => mentions(text, name));

export function matchJob(skills: string[], profile: ResumeProfile): JobMatch {
  const resume = [
    ...profile.skills.flatMap((g) => g.items.map((i) => i.name)),
    ...profile.projects.flatMap((p) => p.stack),
    ...listClaims(profile).map((c) => c.text),
  ].join('\n');
  // Two names for one skill count once.
  const unique = [...new Map(skills.map((s) => [namesFor(s)[0]!.toLowerCase(), s])).values()];
  return {
    matched: unique.filter((s) => mentionsSkill(resume, s)),
    missing: unique.filter((s) => !mentionsSkill(resume, s)),
  };
}
