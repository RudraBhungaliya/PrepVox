import type { ResumeRow } from '@prepvox/db';
import { Engine, MAX_RESUME_CHARS, ResumeProfile, type ResumeDto, type ResumeSummary } from '@prepvox/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { currentUserId, ensureUser, requireUserId } from '../auth';
import { AppError, notFound } from '../errors';
import { extractResumeText, validateResumeText } from '../resume/extract';
import { parseResume } from '../resume/parse';

export const IdParams = z.object({ id: z.uuid() });
const PasteBody = z.object({ text: z.string().max(MAX_RESUME_CHARS * 2) });
/** Routes that call a model get a tighter limit than plain reads. */
export const EXPENSIVE = { rateLimit: { max: 20, timeWindow: '1 minute' } };

export function toResumeDto(row: ResumeRow): ResumeDto {
  return {
    id: row.id,
    fileName: row.fileName,
    profile: ResumeProfile.parse(row.parsedJson),
    engine: Engine.parse(row.engine),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function resumeRoutes(app: FastifyInstance, { db, llm, config }: Deps) {
  app.post('/resumes', { config: EXPENSIVE }, async (request, reply) => {
    let fileName = 'Pasted resume';
    let rawText: string;
    if (request.isMultipart()) {
      const file = await request.file();
      if (!file) throw new AppError(400, 'NO_FILE', 'Choose a PDF or DOCX file to upload.');
      fileName = file.filename.replace(/[\u0000-\u001F]/g, '').slice(0, 200) || 'Resume';
      rawText = await extractResumeText(await file.toBuffer());
    } else {
      rawText = validateResumeText(PasteBody.parse(request.body).text);
    }
    const { profile, engine } = await parseResume(rawText, llm, request.log);
    const userId = await ensureUser(db, config, request, reply);
    if (profile.name) {
      await db.user.updateMany({ where: { id: userId, name: null }, data: { name: profile.name } });
    }
    const row = await db.resume.create({
      data: { userId, fileName, rawText, parsedJson: profile, engine },
    });
    return reply.code(201).send(toResumeDto(row));
  });

  app.get('/resumes', async (request): Promise<ResumeSummary[]> => {
    const userId = currentUserId(request);
    if (!userId) return [];
    const rows = await db.resume.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map((row) => ({
      id: row.id,
      fileName: row.fileName,
      targetRole: ResumeProfile.parse(row.parsedJson).targetRole,
      createdAt: row.createdAt.toISOString(),
    }));
  });

  /** Also deletes every interview and report built from the resume. */
  app.delete('/resumes/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const { count } = await db.resume.deleteMany({ where: { id, userId: requireUserId(request) } });
    if (!count) throw notFound('Resume');
    return reply.code(204).send();
  });

  app.get('/resumes/:id', async (request) => {
    const { id } = IdParams.parse(request.params);
    const row = await db.resume.findFirst({ where: { id, userId: requireUserId(request) } });
    if (!row) throw notFound('Resume');
    return toResumeDto(row);
  });

  app.put('/resumes/:id/profile', async (request) => {
    const { id } = IdParams.parse(request.params);
    const profile = ResumeProfile.parse(request.body);
    const { count } = await db.resume.updateMany({
      where: { id, userId: requireUserId(request) },
      data: { parsedJson: profile },
    });
    if (!count) throw notFound('Resume');
    return toResumeDto(await db.resume.findUniqueOrThrow({ where: { id } }));
  });
}
