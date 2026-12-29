import { JobSkills, jobSkillsPrompt, mentions } from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Llm } from '../llm';
import { KNOWN_TECH } from '../resume/topics';

/** Lists the tools a job asks for, in order of importance where that can be told. */
export async function readJobSkills(text: string, llm: Llm | null, log: Pick<FastifyBaseLogger, 'warn'>): Promise<string[]> {
  if (llm) {
    try {
      const { skills } = await llm.generate({ name: 'job_skills', prompt: jobSkillsPrompt(text), schema: JobSkills, timeoutMs: 15_000 });
      if (skills.length) return skills;
    } catch (err) {
      log.warn({ err }, 'reading the job description failed; using rules');
    }
  }
  const position = (term: string) => text.toLowerCase().indexOf(term.toLowerCase());
  return [...new Set(KNOWN_TECH)].filter((term) => mentions(text, term)).sort((a, b) => position(a) - position(b));
}
