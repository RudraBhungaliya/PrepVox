import { Document, Packer, Paragraph } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { listClaims } from '@prepvox/shared';
import { extractResumeText, validateResumeText } from '../src/resume/extract';
import { parseResume } from '../src/resume/parse';
import { parseResumeWithRules } from '../src/resume/rules';
import { RESUME } from './helpers';

async function pdfOf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([700, 900]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  text.split('\n').forEach((line, i) => line && page.drawText(line, { x: 30, y: 860 - i * 18, size: 10, font }));
  return Buffer.from(await doc.save());
}

describe('parseResumeWithRules', () => {
  const profile = parseResumeWithRules(RESUME);

  it('finds identity and target role', () => {
    expect(profile.name).toBe('Asha Rao');
    expect(profile.targetRole).toBe('Backend Engineer');
  });
  it('separates roles, companies and dates', () => {
    expect(profile.experiences).toMatchObject([
      { role: 'Software Engineer', company: 'Finlytics', duration: 'Jan 2023 – Present' },
      { role: 'Software Engineering Intern', company: 'Cloudnine', duration: 'May 2022 - Dec 2022' },
    ]);
  });
  it('rejoins wrapped bullets and separates quantified ones', () => {
    const [job] = profile.experiences;
    expect(job!.bullets).toHaveLength(3);
    expect(job!.bullets[1]).toMatch(/replacing a nightly batch job$/);
    expect(job!.claimedMetrics).toHaveLength(2);
  });
  it('reads project stacks in both common formats', () => {
    expect(profile.projects.map((p) => [p.name, p.stack])).toEqual([
      ['RideShare Matcher', ['Go', 'PostgreSQL', 'Docker']],
      ['DocChat', ['Python', 'FastAPI', 'pgvector']],
    ]);
  });
  it('grades skills by the evidence behind them', () => {
    const signal = Object.fromEntries(profile.skills.flatMap((g) => g.items.map((i) => [i.name, i.signal])));
    expect(signal).toMatchObject({ Redis: 'demonstrated', Docker: 'used', Terraform: 'listed', 'AWS (S3, EC2)': 'listed' });
  });
  it('reads education and suggests focus areas', () => {
    expect(profile.education[0]).toMatchObject({ institution: 'National Institute of Technology', duration: '2018 - 2022' });
    expect(profile.focusAreas.length).toBeGreaterThanOrEqual(3);
  });
  it('keeps usable lines when there are no headings', () => {
    const loose = parseResumeWithRules('I built a billing service in Go that handles refunds.\nI also ran the on-call rotation for four teams last year.');
    expect(listClaims(loose)).toHaveLength(2);
  });
});

describe('extractResumeText', () => {
  it('reads a PDF line by line', async () => {
    const text = await extractResumeText(await pdfOf(RESUME));
    expect(parseResumeWithRules(text).experiences).toHaveLength(2);
  });
  it('reads a DOCX, keeping bullets', async () => {
    const children = RESUME.split('\n').map((l) =>
      l.startsWith('•') ? new Paragraph({ text: l.slice(2), bullet: { level: 0 } }) : new Paragraph(l),
    );
    const text = await extractResumeText(await Packer.toBuffer(new Document({ sections: [{ children }] })));
    expect(parseResumeWithRules(text).projects).toHaveLength(2);
  });
  it.each([
    ['unsupported content', Buffer.from('just text named resume.pdf'), 'UNSUPPORTED_FILE'],
    ['a tiny file', Buffer.from('x'), 'UNSUPPORTED_FILE'],
    ['a damaged PDF', Buffer.from('%PDF-1.7 broken'), 'UNREADABLE_FILE'],
    ['an oversized file', Buffer.alloc(5 * 1024 * 1024 + 1), 'FILE_TOO_LARGE'],
  ])('rejects %s', async (_name, file, code) => {
    await expect(extractResumeText(file)).rejects.toMatchObject({ code });
  });
  it('explains when a PDF has no text layer', async () => {
    await expect(extractResumeText(await pdfOf(''))).rejects.toMatchObject({ code: 'RESUME_TOO_SHORT' });
  });
  it('strips characters Postgres cannot store', () => {
    expect(validateResumeText(`a\u0000${RESUME}`)).not.toContain('\u0000');
  });
});

it('falls back to rules when the model fails', async () => {
  const llm = { generate: () => Promise.reject(new Error('down')), stream: () => { throw new Error('unused'); } };
  const result = await parseResume(RESUME, llm, { warn: () => {} });
  expect(result.engine).toBe('rules');
  expect(result.profile.name).toBe('Asha Rao');
});
