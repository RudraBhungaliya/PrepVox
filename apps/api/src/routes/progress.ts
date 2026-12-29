import { PRACTICE_DURATION_MIN, QuestionFeedback, QuestionGraph, type Progress } from '@prepvox/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { currentUserId, requireUserId } from '../auth';
import { AppError } from '../errors';
import { averageByKind, averageSkills, pickPractice, trackClaims } from '../progress';
import { EXPENSIVE } from './resumes';
import { sessionInclude, toSessionDto } from './sessions';

const MAX_SESSIONS = 100;

export async function progressRoutes(app: FastifyInstance, { db }: Deps) {
  /** Scored sessions, oldest first. */
  async function scoredSessions(userId: string) {
    const newest = await db.interviewSession.findMany({
      where: { report: { isNot: null }, blueprint: { resume: { userId } } },
      include: { blueprint: true, report: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_SESSIONS,
    });
    const rows = newest.reverse();
    const scored = rows.map((r) => ({
      sessionId: r.id,
      nodes: QuestionGraph.parse(r.blueprint.questionGraphJson).nodes,
      feedback: z.array(QuestionFeedback).parse(r.report!.perQuestionFeedbackJson),
    }));
    return { rows, scored };
  }

  app.get('/progress', async (request): Promise<Progress> => {
    const userId = currentUserId(request);
    if (!userId) return { interviews: [], areas: [], skills: null, claims: [] };
    const { rows, scored } = await scoredSessions(userId);
    const full = rows.filter((r) => !r.blueprint.isDrill);
    const claims = trackClaims(scored);
    return {
      claims,
      areas: averageByKind(claims),
      skills: averageSkills(full.map((r) => r.report!)),
      interviews: full.map((r) => ({
        sessionId: r.id,
        targetRole: r.blueprint.targetRole,
        overallScore: r.report!.overallScore,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });

  /** Starts a short round on the weakest questions from every interview so far. */
  app.post('/progress/practice', { config: EXPENSIVE }, async (request, reply) => {
    const { rows, scored } = await scoredSessions(requireUserId(request));
    const { nodes, sessionId } = pickPractice(scored);
    const source = rows.find((r) => r.id === sessionId);
    if (!source) throw new AppError(409, 'NOTHING_WEAK', 'You have no weak points to practise right now.');
    const { resumeId, targetRole, roundType, difficulty, engine } = source.blueprint;
    const row = await db.interviewSession.create({
      data: {
        mode: source.mode,
        blueprint: {
          create: {
            resumeId,
            targetRole,
            roundType,
            difficulty,
            engine,
            durationMin: PRACTICE_DURATION_MIN,
            focusAreas: nodes.map((n) => n.topic),
            questionGraphJson: { nodes },
            isDrill: true,
          },
        },
      },
      include: sessionInclude,
    });
    return reply.code(201).send(toSessionDto(row));
  });
}
