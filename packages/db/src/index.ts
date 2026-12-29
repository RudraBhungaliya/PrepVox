import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client';

export { Prisma, PrismaClient } from './generated/client';
export type {
  EvaluationReport as EvaluationReportRow,
  InterviewBlueprint as BlueprintRow,
  InterviewSession as SessionRow,
  Resume as ResumeRow,
  TranscriptTurn as TranscriptTurnRow,
  User as UserRow,
} from './generated/client';

export function createDb(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
