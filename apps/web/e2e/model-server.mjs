// A stand-in for an OpenAI-compatible model: fixed answers, real HTTP and streaming.
import { createServer } from 'node:http';

const replies = {
  resume_profile: () => ({
    name: 'Asha Rao',
    targetRole: 'Platform Engineer',
    skills: [{ category: 'Data', items: [{ name: 'Redis', signal: 'demonstrated' }] }],
    experiences: [
      {
        company: 'Finlytics',
        role: 'Software Engineer',
        duration: '2023 - Present',
        bullets: ['Cut checkout API p95 latency from 900ms to 210ms by adding a Redis read-through cache'],
        claimedMetrics: [],
      },
    ],
    projects: [],
    education: [],
    focusAreas: ['Caching'],
  }),
  job_skills: () => ({ skills: ['Redis', 'Kubernetes'] }),
  question_graph: (user) => ({
    nodes: ['How did you size that cache?', 'How did you measure those 900 milliseconds?', 'What broke after launch?', 'Who disagreed with the cache?'].map((primaryQuestion, i) => ({
      id: `q${i + 1}`,
      topic: `Model topic ${i + 1}`,
      kind: ['technical', 'experience', 'behavioral', 'system_design'][i],
      sourceClaim: user.match(/1\. \[.*?\] (.+)/)[1],
      primaryQuestion,
      followUpTriggers: { whenVague: ['Which keys?'], whenStrong: ['What about stampedes?'] },
      rubricCriteria: ['Names a number', 'Names a trade-off'],
    })),
  }),
  critique: () => ({ verdicts: [] }),
  answer_review: () => ({
    technicalDepth: 82,
    clarity: 74,
    resumeConsistency: 78,
    answerSummary: 'You explained the cache.',
    quotes: ['writes were rare', 'something never said'],
    wentWell: ['You gave a clear reason.'],
    missing: ['Mention the cost.'],
    strongerAnswer: ['Open with the 900 ms baseline.'],
  }),
  review_summary: () => ({ strengths: ['Model strength.'], weakAreas: ['Model weakness.'] }),
};

createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const { stream, messages, response_format } = JSON.parse(body || '{}');
  if (!messages) return res.end('ok');
  if (!stream) {
    res.setHeader('content-type', 'application/json');
    const content = JSON.stringify(replies[response_format.json_schema.name](messages[1].content));
    return res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  }
  res.setHeader('content-type', 'text/event-stream');
  for (const word of 'Streamed reply here. What happened next with the cache?'.split(/(?<= )/)) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: word } }] })}\n\n`);
    await new Promise((r) => setTimeout(r, 20));
  }
  res.end('data: [DONE]\n\n');
}).listen(Number(process.argv[2]), '127.0.0.1');
