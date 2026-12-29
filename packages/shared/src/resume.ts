import { z } from 'zod';

/**
 * How well the resume backs up a skill:
 * - listed: only appears in a skills section
 * - used: appears in an experience or project
 * - demonstrated: appears in a line that also states a measurable result
 */
export const SkillSignal = z.enum(['listed', 'used', 'demonstrated']);
export type SkillSignal = z.infer<typeof SkillSignal>;

const line = z.string().trim().max(600);
const label = z.string().trim().max(160);

export const SkillGroup = z.object({
  category: label.min(1),
  items: z.array(z.object({ name: label.min(1), signal: SkillSignal.default('listed') })).max(60),
});

export const Experience = z.object({
  company: label.default(''),
  role: label.default(''),
  duration: label.default(''),
  bullets: z.array(line).max(20).default([]),
  claimedMetrics: z.array(line).max(20).default([]),
});
export type Experience = z.infer<typeof Experience>;

export const Project = z.object({
  name: label.default(''),
  stack: z.array(label).max(30).default([]),
  architectureHighlights: z.array(line).max(20).default([]),
  metrics: z.array(line).max(20).default([]),
});
export type Project = z.infer<typeof Project>;

export const Education = z.object({
  institution: label.default(''),
  degree: label.default(''),
  duration: label.default(''),
});

export const ResumeProfile = z.object({
  name: label.default(''),
  targetRole: label.default(''),
  skills: z.array(SkillGroup).max(20).default([]),
  experiences: z.array(Experience).max(20).default([]),
  projects: z.array(Project).max(20).default([]),
  education: z.array(Education).max(10).default([]),
  focusAreas: z.array(label).max(10).default([]),
});
export type ResumeProfile = z.infer<typeof ResumeProfile>;

export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const MIN_RESUME_CHARS = 120;
export const MAX_RESUME_CHARS = 40_000;

export type ResumeClaim = {
  text: string;
  /** Where the claim lives, e.g. "Backend Engineer at Acme" or the project name. */
  context: string;
  source: 'experience' | 'project';
  stack: string[];
  hasMetric: boolean;
};

const METRIC =
  /(\d[\d,.]*\s?(%|x\b|ms\b|s\b|sec|k\b|m\b|b\b|gb|tb|mb|rps|qps|tps|\+|users|requests|customers|hours|days|weeks|minutes|queries|events|records|rows))|([$€£₹]\s?\d)|(\b\d{1,3}(,\d{3})+\b)/i;

export function hasMetric(text: string): boolean {
  return METRIC.test(text);
}

/** Every line on the profile an interviewer could reasonably ask about, in resume order. */
export function listClaims(profile: ResumeProfile): ResumeClaim[] {
  const skills = profile.skills.flatMap((g) => g.items.map((i) => i.name));
  const claims: ResumeClaim[] = [];
  for (const e of profile.experiences) {
    const context = [e.role, e.company].filter(Boolean).join(' at ');
    for (const text of e.bullets.filter(Boolean)) {
      claims.push({
        text,
        context,
        source: 'experience',
        stack: skills.filter((s) => mentions(text, s)),
        hasMetric: hasMetric(text),
      });
    }
  }
  for (const p of profile.projects) {
    const seen = new Set<string>();
    for (const text of [...p.architectureHighlights, ...p.metrics].filter(Boolean)) {
      if (seen.has(text)) continue;
      seen.add(text);
      claims.push({
        text,
        context: p.name,
        source: 'project',
        stack: p.stack,
        hasMetric: hasMetric(text),
      });
    }
  }
  return claims;
}

/** Each skill group as a line, such as "Languages: Go, Python", so questions about skills have a source. */
export function skillLines(profile: ResumeProfile): string[] {
  return profile.skills.filter((g) => g.items.length).map((g) => `${g.category}: ${g.items.map((i) => i.name).join(', ')}`.slice(0, 600));
}

/** Whole-term, case-insensitive match that copes with names such as C++, Node.js and .NET. */
export function mentions(text: string, term: string): boolean {
  if (!term.trim()) return false;
  const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}+#])`, 'iu').test(text);
}
