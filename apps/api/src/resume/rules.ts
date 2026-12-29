import { ResumeProfile, hasMetric, mentions } from '@prepvox/shared';
import { KNOWN_TECH, rankTopics } from './topics';

type Section = 'header' | 'skills' | 'experience' | 'projects' | 'education' | 'other';
type Entry = { heading: string[]; bullets: string[] };

const HEADINGS: [Section, RegExp][] = [
  ['skills', /^(technical |core |key )?(skills|technologies|tech stack|competencies)( (summary|and tools|& tools))?$/i],
  ['experience', /^(work |professional |relevant |industry )?(experience|employment|work history|internships?)( history)?$/i],
  ['projects', /^(personal |academic |selected |key |side |notable |technical )?projects$/i],
  ['education', /^(education|academics?|academic background|qualifications)$/i],
  ['other', /^(professional )?(summary|objective|profile|about( me)?|certifications?|achievements?|awards|honou?rs|publications|languages|interests|hobbies|activities|leadership|volunteering|references|extracurriculars?|positions? of responsibility|coursework|(certifications?|achievements?|awards|honou?rs) (and|&) \w+)$/i],
];
const BULLET = /^\s*[•\-*–▪●◦‣∙➢]\s+/;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(?:${MONTH}\\s*'?\\d{2,4}|\\d{1,2}/\\d{4}|(?:19|20)\\d{2})`;
const DATE_RANGE = new RegExp(`\\(?${DATE}\\s*(?:-|–|—|to)\\s*(?:${DATE}|present|current|now|ongoing)\\)?|\\(?${DATE}\\)?$`, 'i');
const ROLE = /\b(engineer|developer|intern|scientist|architect|analyst|designer|researcher|manager|lead|consultant|administrator|sde|swe|assistant|freelancer|founder|programmer)\b/i;
const DEGREE = /\b(b\.?\s?tech|m\.?\s?tech|b\.?\s?e\b|b\.?\s?sc?|m\.?\s?sc?|bachelor|master|ph\.?d|mba|bca|mca|diploma|degree)/i;
const URLS = /(https?:\/\/|www\.)\S+|\S+@\S+/gi;

/** Reads a resume without a model. Conservative: it copies lines and never invents them. */
export function parseResumeWithRules(text: string): ResumeProfile {
  const sections = splitSections(text);
  const experiences = splitEntries(sections.experience).map(toExperience);
  const listed = parseSkills(sections.skills);
  const listedNames = listed.flatMap((g) => g.items);
  const projects = splitEntries(sections.projects).map((e) => toProject(e, listedNames));

  // Without recognisable headings, keep the substantial lines so the user can still edit and proceed.
  if (!experiences.length && !projects.length) {
    const bullets = [...sections.header, ...sections.other]
      .map((l) => l.replace(BULLET, '').trim())
      .filter((l) => l.split(/\s+/).length >= 6 && !l.match(URLS));
    if (bullets.length) experiences.push({ company: '', role: '', duration: '', ...splitMetrics(bullets) });
  }

  const evidence = [
    ...experiences.flatMap((e) => e.bullets),
    ...projects.flatMap((p) => [p.stack.join(', '), ...p.architectureHighlights]),
  ];
  const signal = (name: string) => {
    const lines = evidence.filter((l) => mentions(l, name));
    return lines.some(hasMetric) ? 'demonstrated' : lines.length ? 'used' : 'listed';
  };
  const skills = listed.map((g) => ({
    category: g.category,
    items: g.items.map((name) => ({ name, signal: signal(name) })),
  }));
  if (!skills.length) {
    const found = KNOWN_TECH.filter((t) => evidence.some((l) => mentions(l, t)));
    if (found.length) skills.push({ category: 'Technologies', items: found.map((name) => ({ name, signal: signal(name) })) });
  }

  return ResumeProfile.parse(
    clip({
      name: findName(sections.header),
      targetRole: findRole(sections.header, experiences.map((e) => e.role), [...listedNames, ...evidence]),
      skills,
      experiences,
      projects,
      education: parseEducation(sections.education),
      focusAreas: rankTopics(evidence.length ? evidence : listedNames).slice(0, 6),
    }),
  );
}

function splitSections(text: string): Record<Section, string[]> {
  const out: Record<Section, string[]> = { header: [], skills: [], experience: [], projects: [], education: [], other: [] };
  let current: Section = 'header';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bare = line.replace(/^[#*\s]+|[:*\s_]+$/g, '');
    const heading = HEADINGS.find(([, re]) => re.test(bare));
    if (heading) current = heading[0];
    else out[current].push(line);
  }
  return out;
}

function splitEntries(lines: string[]): Entry[] {
  const entries: Entry[] = [];
  let entry: Entry | undefined;
  for (const line of lines) {
    if (BULLET.test(line)) {
      entry ??= push(entries);
      entry.bullets.push(line.replace(BULLET, '').trim());
      continue;
    }
    const previous = entry?.bullets.at(-1);
    if (entry && previous && isContinuation(previous, line)) {
      entry.bullets[entry.bullets.length - 1] = `${previous} ${line}`;
    } else if (!entry || entry.bullets.length > 0) {
      entry = push(entries);
      entry.heading.push(line);
    } else if (line.split(/\s+/).length > 12 && !DATE_RANGE.test(line)) {
      // A long unbulleted line under a heading is a description.
      entry.bullets.push(line);
    } else {
      entry.heading.push(line);
    }
  }
  return entries;
}

function push(entries: Entry[]): Entry {
  const entry: Entry = { heading: [], bullets: [] };
  entries.push(entry);
  return entry;
}

/** PDFs wrap long bullets onto unmarked lines; join those back together. */
function isContinuation(previous: string, line: string): boolean {
  if (/[.!?]$/.test(previous) || DATE_RANGE.test(line) || line.includes('|')) return false;
  return /^[a-z(%&,+]/.test(line) || /(,|\b(and|or|with|to|by|for|of|the|a|in|using|from))$/i.test(previous) || previous.length > 85;
}

function splitMetrics(bullets: string[]) {
  return { bullets, claimedMetrics: bullets.filter(hasMetric) };
}

function takeDuration(heading: string[]): { duration: string; rest: string[] } {
  let duration = '';
  const rest = heading
    .map((line) => {
      const match = !duration && line.match(DATE_RANGE);
      if (!match) return line;
      duration = match[0].replace(/[()]/g, '').trim();
      return line.replace(match[0], '');
    })
    .flatMap((line) => line.split(/\s+[|–—·•-]\s+|\t+|\s{3,}|\s+at\s+|,\s+/))
    .map((part) => part.replace(/^[\s|,–—·-]+|[\s|,–—·-]+$/g, ''))
    .filter(Boolean);
  return { duration, rest };
}

function toExperience(entry: Entry) {
  const { duration, rest } = takeDuration(entry.heading);
  const role = rest.find((p) => ROLE.test(p)) ?? '';
  const company = rest.find((p) => p !== role) ?? '';
  return { company, role, duration, ...splitMetrics(entry.bullets) };
}

function toProject(entry: Entry, skills: string[]) {
  const stackLine = /^(tech(nologies)?( stack| used)?|stack|built with|tools)\s*[:–-]\s*/i;
  const stackLines = [...entry.heading, ...entry.bullets].filter((l) => stackLine.test(l));
  const bullets = entry.bullets.filter((l) => !stackLine.test(l));
  const heading = (entry.heading.find((l) => !stackLine.test(l)) ?? '').replace(URLS, '').replace(DATE_RANGE, '');
  const [name = '', ...details] = heading.split(/\s*[|–—]\s*|\s+-\s+|\s*\((?=[^)]*\))|:\s+/);
  const inline = details.map((d) => d.replace(/\)\s*$/, '')).filter((d) => d.includes(',') || KNOWN_TECH.some((t) => mentions(d, t)));
  let stack = [...stackLines.map((l) => l.replace(stackLine, '')), ...inline].flatMap(splitList);
  if (!stack.length) {
    const prose = [heading, ...bullets].join(' ');
    stack = [...new Set([...skills, ...KNOWN_TECH])].filter((t) => mentions(prose, t));
  }
  return {
    name: name.trim(),
    stack: [...new Set(stack)],
    architectureHighlights: bullets,
    metrics: bullets.filter(hasMetric),
  };
}

function parseSkills(lines: string[]): { category: string; items: string[] }[] {
  const groups: { category: string; items: string[] }[] = [];
  for (const line of lines.map((l) => l.replace(BULLET, ''))) {
    const match = line.match(/^([^:,]{2,40}):\s*(.+)$/);
    const items = splitList(match ? match[2]! : line);
    if (!items.length) continue;
    const previous = groups.at(-1);
    if (match) groups.push({ category: match[1]!.trim(), items });
    else if (previous) previous.items.push(...items);
    else groups.push({ category: 'Skills', items });
  }
  return groups.map((g) => ({ ...g, items: [...new Set(g.items)] }));
}

/** Splits on separators that are not inside parentheses, as in "AWS (S3, EC2), Docker". */
function splitList(text: string): string[] {
  return text
    .split(/[,;|•·](?![^(]*\))/)
    .map((s) => s.trim().replace(/\.$/, ''))
    .filter((s) => s.length > 0 && s.length <= 60);
}

function parseEducation(lines: string[]) {
  const entries: { institution: string; degree: string; duration: string }[] = [];
  for (const line of lines.map((l) => l.replace(BULLET, ''))) {
    const { duration, rest } = takeDuration([line]);
    const text = rest.join(', ');
    const isDegree = DEGREE.test(text);
    const isInstitution = /university|institute|college|school|iit|nit\b|academy/i.test(text);
    if (!isDegree && !isInstitution) {
      const last = entries.at(-1);
      if (last && duration && !last.duration) last.duration = duration;
      continue;
    }
    const last = entries.at(-1);
    if (last && isInstitution && !last.institution) last.institution = text;
    else if (last && isDegree && !isInstitution && !last.degree) last.degree = text;
    else if (isDegree && isInstitution) {
      const degree = rest.filter((p) => !/university|institute|college|school|iit|nit\b|academy/i.test(p));
      entries.push({ degree: degree.join(', '), institution: rest.filter((p) => !degree.includes(p)).join(', '), duration });
      continue;
    } else entries.push({ institution: isInstitution ? text : '', degree: isDegree ? text : '', duration });
    const current = entries.at(-1)!;
    current.duration ||= duration;
  }
  return entries;
}

function findName(header: string[]): string {
  const line = header.slice(0, 4).find((l) => {
    const first = l.split(/\s+[|•·–—]\s+/)[0]!;
    return /^[\p{L}][\p{L}.'’-]*(\s+[\p{L}][\p{L}.'’-]*){0,4}$/u.test(first) && !ROLE.test(first) && !/resume|curriculum/i.test(first);
  });
  return tidyName(line?.split(/\s+[|•·–—]\s+/)[0] ?? '');
}

/** Resumes often print the name in capitals, which reads badly in a greeting. */
export function tidyName(name: string): string {
  const shouted = name === name.toUpperCase();
  return shouted ? name.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase()) : name;
}

function findRole(header: string[], roles: string[], evidence: string[]): string {
  const headline = header
    .slice(1, 5)
    .flatMap((l) => l.split(/\s*[|•·]\s*/))
    .find((l) => ROLE.test(l) && l.split(/\s+/).length <= 6);
  const role = headline ?? roles.find((r) => ROLE.test(r) && !/^intern$/i.test(r));
  if (role) {
    const cleaned = role.replace(/\b(intern(ship)?|trainee)\b/gi, '').replace(/\bEngineering\s*$/i, 'Engineer').replace(/\s{2,}/g, ' ').trim();
    if (ROLE.test(cleaned)) return cleaned;
  }
  const has = (...terms: string[]) => terms.some((t) => evidence.some((l) => mentions(l, t)));
  if (has('PyTorch', 'TensorFlow', 'scikit-learn')) return 'Machine Learning Engineer';
  const front = has('React', 'Next.js', 'Vue', 'Angular');
  const back = has('Node.js', 'PostgreSQL', 'MongoDB', 'Django', 'FastAPI', 'Spring Boot', 'Express');
  if (front && back) return 'Full-Stack Engineer';
  if (front) return 'Frontend Engineer';
  return back ? 'Backend Engineer' : 'Software Engineer';
}

/** Cuts over-long values to the schema's limits instead of rejecting the whole resume. */
function clip<T>(value: T, key = ''): T {
  if (typeof value === 'string') {
    const long = ['bullets', 'claimedMetrics', 'architectureHighlights', 'metrics'].includes(key);
    return value.trim().slice(0, long ? 600 : 160) as T;
  }
  if (Array.isArray(value)) {
    const limits: Record<string, number> = { items: 60, stack: 30, education: 10, focusAreas: 10 };
    return value.slice(0, limits[key] ?? 20).map((v) => clip(v, key)) as T;
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clip(v, k)])) as T;
  }
  return value;
}
