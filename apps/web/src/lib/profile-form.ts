import { hasMetric, mentions, type ResumeProfile, type SkillSignal } from '@prepvox/shared';

/** Editable form of a profile: lists become text, one item per line or separated by commas. */
export type ProfileForm = {
  name: string;
  targetRole: string;
  focusAreas: string;
  skills: { category: string; items: string }[];
  experiences: { company: string; role: string; duration: string; bullets: string }[];
  projects: { name: string; stack: string; highlights: string }[];
  education: { institution: string; degree: string; duration: string }[];
};

export function toForm(profile: ResumeProfile): ProfileForm {
  return {
    name: profile.name,
    targetRole: profile.targetRole,
    focusAreas: profile.focusAreas.join('; '),
    skills: profile.skills.map((g) => ({ category: g.category, items: g.items.map((i) => i.name).join(', ') })),
    experiences: profile.experiences.map((e) => ({ company: e.company, role: e.role, duration: e.duration, bullets: e.bullets.join('\n') })),
    projects: profile.projects.map((p) => ({
      name: p.name,
      stack: p.stack.join(', '),
      highlights: [...new Set([...p.architectureHighlights, ...p.metrics])].join('\n'),
    })),
    education: profile.education,
  };
}

const lines = (text: string) => text.split('\n').map((l) => l.replace(/^\s*[•*-]\s+/, '').trim()).filter(Boolean);
/** Splits on the separator, except inside parentheses as in "AWS (S3, EC2)". */
const list = (text: string, separator: ',' | ';') =>
  [...new Set(text.split(new RegExp(`${separator}(?![^(]*\\))`)).map((s) => s.trim()).filter(Boolean))];

export function fromForm(form: ProfileForm): ResumeProfile {
  const experiences = form.experiences
    .map(({ bullets, ...rest }) => ({ ...rest, bullets: lines(bullets) }))
    .filter((e) => e.company || e.role || e.bullets.length)
    .map((e) => ({ ...e, claimedMetrics: e.bullets.filter(hasMetric) }));
  const projects = form.projects
    .map((p) => ({ name: p.name, stack: list(p.stack, ','), architectureHighlights: lines(p.highlights) }))
    .filter((p) => p.name || p.architectureHighlights.length)
    .map((p) => ({ ...p, metrics: p.architectureHighlights.filter(hasMetric) }));
  // Edits can add or remove the evidence for a skill, so grade them again.
  const evidence = [...experiences.flatMap((e) => e.bullets), ...projects.flatMap((p) => [p.stack.join(', '), ...p.architectureHighlights])];
  const signal = (name: string): SkillSignal => {
    const found = evidence.filter((l) => mentions(l, name));
    return found.some(hasMetric) ? 'demonstrated' : found.length ? 'used' : 'listed';
  };
  return {
    name: form.name,
    targetRole: form.targetRole,
    focusAreas: list(form.focusAreas, ';').slice(0, 10),
    skills: form.skills
      .map((g) => ({ category: g.category.trim() || 'Skills', items: list(g.items, ',').map((name) => ({ name, signal: signal(name) })) }))
      .filter((g) => g.items.length),
    experiences,
    projects,
    education: form.education.filter((e) => e.institution || e.degree),
  };
}
