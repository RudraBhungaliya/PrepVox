-- CreateEnum
CREATE TYPE "RoundType" AS ENUM ('TECHNICAL_DEEP_DIVE', 'PROJECT_EXPERIENCE', 'BEHAVIORAL_SYSTEM_DESIGN', 'MIXED');

-- CreateEnum
CREATE TYPE "Difficulty" AS ENUM ('NEW_GRAD', 'MID', 'SENIOR');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('CREATED', 'LIVE', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SessionMode" AS ENUM ('VOICE', 'TEXT_FALLBACK');

-- CreateEnum
CREATE TYPE "TurnRole" AS ENUM ('INTERVIEWER', 'CANDIDATE');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT,
    "name" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Resume" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "rawText" TEXT NOT NULL,
    "parsedJson" JSONB NOT NULL,
    "engine" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Resume_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewBlueprint" (
    "id" TEXT NOT NULL,
    "resumeId" TEXT NOT NULL,
    "targetRole" TEXT NOT NULL,
    "roundType" "RoundType" NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "durationMin" INTEGER NOT NULL,
    "focusAreas" TEXT[],
    "questionGraphJson" JSONB NOT NULL,
    "engine" TEXT NOT NULL,
    "isDrill" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterviewBlueprint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterviewSession" (
    "id" TEXT NOT NULL,
    "blueprintId" TEXT NOT NULL,
    "parentSessionId" TEXT,
    "status" "SessionStatus" NOT NULL DEFAULT 'CREATED',
    "mode" "SessionMode" NOT NULL DEFAULT 'VOICE',
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSec" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterviewSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TranscriptTurn" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "role" "TurnRole" NOT NULL,
    "content" TEXT NOT NULL,
    "questionNodeId" TEXT,
    "timestampMs" INTEGER NOT NULL,
    "audioMetaJson" JSONB,

    CONSTRAINT "TranscriptTurn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvaluationReport" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "overallScore" INTEGER NOT NULL,
    "technicalDepthScore" INTEGER NOT NULL,
    "clarityScore" INTEGER NOT NULL,
    "resumeConsistencyScore" INTEGER NOT NULL,
    "pacingScore" INTEGER NOT NULL,
    "strengthsJson" JSONB NOT NULL,
    "weakAreasJson" JSONB NOT NULL,
    "perQuestionFeedbackJson" JSONB NOT NULL,
    "retryDrillsJson" JSONB NOT NULL,
    "engine" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EvaluationReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Resume_userId_createdAt_idx" ON "Resume"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "InterviewBlueprint_resumeId_idx" ON "InterviewBlueprint"("resumeId");

-- CreateIndex
CREATE INDEX "InterviewSession_blueprintId_idx" ON "InterviewSession"("blueprintId");

-- CreateIndex
CREATE INDEX "InterviewSession_parentSessionId_idx" ON "InterviewSession"("parentSessionId");

-- CreateIndex
CREATE INDEX "TranscriptTurn_sessionId_timestampMs_idx" ON "TranscriptTurn"("sessionId", "timestampMs");

-- CreateIndex
CREATE UNIQUE INDEX "EvaluationReport_sessionId_key" ON "EvaluationReport"("sessionId");

-- AddForeignKey
ALTER TABLE "Resume" ADD CONSTRAINT "Resume_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewBlueprint" ADD CONSTRAINT "InterviewBlueprint_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "Resume"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewSession" ADD CONSTRAINT "InterviewSession_blueprintId_fkey" FOREIGN KEY ("blueprintId") REFERENCES "InterviewBlueprint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterviewSession" ADD CONSTRAINT "InterviewSession_parentSessionId_fkey" FOREIGN KEY ("parentSessionId") REFERENCES "InterviewSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TranscriptTurn" ADD CONSTRAINT "TranscriptTurn_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "InterviewSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluationReport" ADD CONSTRAINT "EvaluationReport_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "InterviewSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
