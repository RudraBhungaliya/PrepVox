import type { BlueprintRow } from '@prepvox/db';
import { BlueprintConfig, Engine, JobMatch, QuestionGraph, ResumeProfile, type BlueprintDto } from '@prepvox/shared';
import type { FastifyInstance } from 'fastify';
import type { Deps } from '../app';
import { requireUserId } from '../auth';
import { generateBlueprint } from '../blueprint/generate';
import { notFound } from '../errors';
import { EXPENSIVE, IdParams } from './resumes';

export function toBlueprintDto(row: BlueprintRow): BlueprintDto {
  return {
    id: row.id,
    resumeId: row.resumeId,
    targetRole: row.targetRole,
    roundType: row.roundType,
    difficulty: row.difficulty,
    durationMin: row.durationMin,
    focusAreas: row.focusAreas,
    graph: QuestionGraph.parse(row.questionGraphJson),
    engine: Engine.parse(row.engine),
    isDrill: row.isDrill,
    jobDescription: row.jobDescription || null,
    jobMatch: JobMatch.nullable().parse(row.jobMatchJson),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function blueprintRoutes(app: FastifyInstance, { db, llm }: Deps) {
  app.post('/resumes/:id/blueprints', { config: EXPENSIVE }, async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const config = BlueprintConfig.parse(request.body);
    const resume = await db.resume.findFirst({ where: { id, userId: requireUserId(request) } });
    if (!resume) throw notFound('Resume');
    const { graph, focusAreas, engine, job } = await generateBlueprint(
      ResumeProfile.parse(resume.parsedJson),
      config,
      llm,
      request.log,
    );
    const row = await db.interviewBlueprint.create({
      data: { resumeId: id, ...config, focusAreas, questionGraphJson: graph, engine, ...(job && { jobMatchJson: job }) },
    });
    return reply.code(201).send(toBlueprintDto(row));
  });

  app.get('/blueprints/:id', async (request) => {
    const { id } = IdParams.parse(request.params);
    const row = await db.interviewBlueprint.findFirst({
      where: { id, resume: { userId: requireUserId(request) } },
    });
    if (!row) throw notFound('Blueprint');
    return toBlueprintDto(row);
  });
}
