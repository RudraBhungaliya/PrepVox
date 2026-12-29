import { QuestionFeedback, QuestionGraph, type Progress } from '@prepvox/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { currentUserId } from '../auth';
import { trackClaims } from '../progress';

const MAX_SESSIONS = 100;

export async function progressRoutes(app: FastifyInstance, { db }: Deps) {
  app.get('/progress', async (request): Promise<Progress> => {
    const userId = currentUserId(request);
    if (!userId) return { interviews: [], claims: [] };
    const newest = await db.interviewSession.findMany({
      where: { report: { isNot: null }, blueprint: { resume: { userId } } },
      include: { blueprint: true, report: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_SESSIONS,
    });
    const rows = newest.reverse();
    return {
      interviews: rows
        .filter((r) => !r.blueprint.isDrill)
        .map((r) => ({
          sessionId: r.id,
          targetRole: r.blueprint.targetRole,
          overallScore: r.report!.overallScore,
          createdAt: r.createdAt.toISOString(),
        })),
      claims: trackClaims(
        rows.map((r) => ({
          sessionId: r.id,
          nodes: QuestionGraph.parse(r.blueprint.questionGraphJson).nodes,
          feedback: z.array(QuestionFeedback).parse(r.report!.perQuestionFeedbackJson),
        })),
      ),
    };
  });
}
