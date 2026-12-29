import { DIFFICULTY_LABELS, ROUND_LABELS } from './blueprint';
import type { BlueprintDto } from './api';
import { readinessLabel, type EvaluationReport } from './evaluation';

export function reportToMarkdown(report: EvaluationReport, blueprint: BlueprintDto): string {
  const list = (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join('\n') : '- Nothing noted');
  const questions = report.perQuestionFeedback.map((f, i) => {
    const node = blueprint.graph.nodes.find((n) => n.id === f.questionNodeId);
    return [
      `### ${i + 1}. ${node?.topic ?? 'Question'} (${f.score}/100)`,
      node && `> ${node.primaryQuestion}`,
      node && `Resume line: *${node.sourceClaim}*`,
      `**Your answer:** ${f.answerSummary}`,
      f.quotes.length > 0 && `**Based on:** ${f.quotes.map((q) => `“${q}”`).join(' ')}`,
      `**What went well**\n\n${list(f.wentWell)}`,
      `**What was missing**\n\n${list(f.missing)}`,
      `**Stronger answer**\n\n${f.strongerAnswer.map((s, n) => `${n + 1}. ${s}`).join('\n')}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  });
  return `${[
    `# PrepVox report: ${blueprint.targetRole}`,
    `${ROUND_LABELS[blueprint.roundType]} · ${DIFFICULTY_LABELS[blueprint.difficulty]} · ${report.createdAt.slice(0, 10)}`,
    `**Overall: ${report.overallScore}/100. ${readinessLabel(report.overallScore)}.**`,
    [
      '| Area | Score |',
      '| --- | --- |',
      `| Technical depth | ${report.technicalDepthScore} |`,
      `| Clarity and structure | ${report.clarityScore} |`,
      `| Resume consistency | ${report.resumeConsistencyScore} |`,
      `| Pacing | ${report.pacingScore} |`,
    ].join('\n'),
    `## Strengths\n\n${list(report.strengths)}`,
    `## Work on next\n\n${list(report.weakAreas)}`,
    `## Question by question`,
    ...questions,
  ].join('\n\n')}\n`;
}
