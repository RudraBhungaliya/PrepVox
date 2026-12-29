import { ResumeProfile, listClaims, resumeExtractionPrompt, type Engine } from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Llm } from '../llm';
import { parseResumeWithRules, tidyName } from './rules';

export async function parseResume(
  text: string,
  llm: Llm | null,
  log: Pick<FastifyBaseLogger, 'warn'>,
): Promise<{ profile: ResumeProfile; engine: Engine }> {
  if (llm) {
    try {
      const profile = await llm.generate({
        name: 'resume_profile',
        prompt: resumeExtractionPrompt(text),
        schema: ResumeProfile,
      });
      if (listClaims(profile).length > 0) return { profile: { ...profile, name: tidyName(profile.name) }, engine: 'llm' };
      log.warn('LLM resume extraction found no claims; using rules');
    } catch (err) {
      log.warn({ err }, 'LLM resume extraction failed; using rules');
    }
  }
  return { profile: parseResumeWithRules(text), engine: 'rules' };
}
