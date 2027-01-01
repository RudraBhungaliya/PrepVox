import { QUESTION_COUNT, RoundType, listClaims, matchJob, planKinds, skillLines, type BlueprintConfig, type QuestionNode } from '@prepvox/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateBlueprint } from '../src/blueprint/generate';
import { groundNodes } from '../src/blueprint/ground';
import { buildGraphWithRules, introduce } from '../src/blueprint/rules';
import type { Llm } from '../src/llm';
import { parseResumeWithRules } from '../src/resume/rules';
import { RESUME, signedInResume, testApp } from './helpers';

const profile = parseResumeWithRules(RESUME);
const claims = listClaims(profile).map((c) => c.text);
const config: BlueprintConfig = { targetRole: 'Backend Engineer', roundType: 'MIXED', difficulty: 'MID', durationMin: 20 };
const log = { warn: () => {} };
const fakeLlm = (nodes: QuestionNode[]) =>
  ({ generate: async ({ name }: { name: string }) => (name === 'critique' ? { verdicts: [] } : { nodes }), stream: () => { throw new Error('unused'); } }) as unknown as Llm;

describe('rule-based questions', () => {
  it.each(RoundType.options)('fills a %s round with distinct questions tied to resume lines', (roundType) => {
    for (const durationMin of [10, 20, 30] as const) {
      const nodes = buildGraphWithRules(profile, { ...config, roundType, durationMin });
      expect(nodes).toHaveLength(QUESTION_COUNT[durationMin]);
      expect(nodes.every((n) => [...claims, ...(n.kind === 'fundamentals' ? skillLines(profile) : [])].includes(n.sourceClaim))).toBe(true);
      expect(new Set(nodes.map((n) => n.primaryQuestion)).size).toBe(nodes.length);
    }
  });
  it('follows the plan: every project in depth, and basics of different technologies', () => {
    const nodes = buildGraphWithRules(profile, { ...config, durationMin: 30 });
    expect(nodes.map((n) => n.kind)).toEqual(planKinds('MIXED', 30));
    expect(nodes.filter((n) => n.kind === 'project_deep_dive').map((n) => n.topic).sort()).toEqual(['DocChat', 'RideShare Matcher']);
    const basics = nodes.filter((n) => n.kind === 'fundamentals').map((n) => n.topic);
    expect(new Set(basics).size).toBe(3);
    const skills = profile.skills.flatMap((g) => g.items.map((i) => i.name)).join(' ');
    for (const topic of basics) expect(skills).toContain(topic.replace(' fundamentals', ''));
  });
  it('asks something else when there are no skills or technical projects', () => {
    const plain = { ...profile, skills: [], projects: [], experiences: [{ company: 'Acme', role: 'Lead', duration: '', bullets: ['Ran three warehouses', 'Reduced late shipments by 18%'], claimedMetrics: [] }] };
    const nodes = buildGraphWithRules(plain, { ...config, durationMin: 10 });
    expect(nodes).toHaveLength(4);
    expect(nodes.some((n) => ['fundamentals', 'project_deep_dive'].includes(n.kind))).toBe(false);
  });
  it('speaks a bullet as a sentence', () => {
    expect(introduce('Cut p95 latency by 40%.', 'At Acme')).toBe('At Acme, you cut p95 latency by 40%.');
    expect(introduce('Fine-tuned a model', '')).toBe('You fine-tuned a model.');
    expect(introduce('Real-time chat with WebSockets', '')).toBe('Your resume mentions Real-time chat with WebSockets.');
  });
});

describe('job description', () => {
  const jobDescription = 'Backend role: Golang, Kafka, PostgreSQL. Kubernetes required. JavaScript a plus.';

  it('matches skills under other names', () => {
    expect(matchJob(['Golang', 'Go', 'Postgres', 'K8s', 'Java'], profile)).toEqual({ matched: ['Go', 'Postgres'], missing: ['K8s', 'Java'] });
  });
  it('asks first about what the job wants, and last about the biggest gap', async () => {
    const { graph, job } = await generateBlueprint(profile, { ...config, jobDescription }, null, log);
    expect(job!.missing).toContain('Kubernetes');
    expect(graph.nodes).toHaveLength(7);
    // The project built on PostgreSQL.
    expect(graph.nodes[0]!.topic).toBe('RideShare Matcher');
    expect(graph.nodes[1]!.topic).toMatch(/Kafka|Go|PostgreSQL/);
    expect(graph.nodes.at(-1)!.primaryQuestion).toMatch(/don't see on your resume/);
    expect(claims).toContain(graph.nodes.at(-1)!.sourceClaim);
  });
  it('leaves the gap question out of a quick drill', async () => {
    const { graph } = await generateBlueprint(profile, { ...config, durationMin: 10, jobDescription }, null, log);
    expect(graph.nodes.some((n) => /not on your resume/.test(n.topic))).toBe(false);
  });
});

describe('grounding model output', () => {
  const node = buildGraphWithRules(profile, config)[0]!;

  it('restores the exact line and drops invented claims', () => {
    const paraphrased = { ...node, sourceClaim: claims[0]!.toLowerCase().replace('adding ', '') };
    const invented = { ...node, sourceClaim: 'Led a 40-person team at Google' };
    expect(groundNodes([paraphrased, invented], claims).map((n) => n.sourceClaim)).toEqual([claims[0]]);
  });
  it('never keeps a follow-up that is a note to the interviewer', () => {
    const followUpTriggers = { whenVague: ['Ask them to name the cached entity', 'Clarify the timeline'], whenStrong: ['Ask why?', 'What did it cost?'] };
    const [kept] = groundNodes([{ ...node, sourceClaim: claims[0]!, followUpTriggers }], claims);
    expect(kept!.followUpTriggers).toEqual({ whenVague: [expect.stringMatching(/^Can you walk me.*\?$/)], whenStrong: ['What did it cost?'] });
  });
  it('uses rules when the model invents everything', async () => {
    const llm = fakeLlm([{ ...node, sourceClaim: 'Won a Nobel prize' }]);
    const result = await generateBlueprint(profile, config, llm, log);
    expect(result.engine).toBe('rules');
    expect(result.graph.nodes).toHaveLength(7);
  });
  it('tops up a short but valid model plan', async () => {
    const nodes = claims.slice(0, 4).map((sourceClaim, i) => ({ ...node, sourceClaim, primaryQuestion: `What was hardest about item ${i}?` }));
    const result = await generateBlueprint(profile, config, fakeLlm(nodes), log);
    expect(result.engine).toBe('llm');
    expect(new Set(result.graph.nodes.map((n) => n.id)).size).toBe(result.graph.nodes.length);
    expect(result.graph.nodes).toHaveLength(7);
    // The model wrote no fundamentals questions, so they come from the bank.
    expect(result.graph.nodes.some((n) => n.kind === 'fundamentals')).toBe(true);
  });
  it('refuses an empty profile', async () => {
    const empty = { ...profile, experiences: [], projects: [] };
    await expect(generateBlueprint(empty, config, null, log)).rejects.toMatchObject({ code: 'NO_CLAIMS' });
  });
});

describe('blueprint routes', () => {
  let ctx: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => void (ctx = await testApp()));
  afterAll(() => ctx.app.close());

  it('creates and returns a blueprint for the owner only', async () => {
    const { resume, cookies } = await signedInResume(ctx.app);
    const url = `/resumes/${resume.id}/blueprints`;
    const created = await ctx.app.inject({ method: 'POST', url, cookies, payload: config });
    expect(created.statusCode).toBe(201);
    const get = `/blueprints/${created.json().id}`;
    expect((await ctx.app.inject({ url: get, cookies })).json()).toEqual(created.json());
    const other = await signedInResume(ctx.app);
    expect((await ctx.app.inject({ url: get, cookies: other.cookies })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'POST', url, cookies: other.cookies, payload: config })).statusCode).toBe(404);
  });
  it('stores how the resume matches the job', async () => {
    const { resume, cookies } = await signedInResume(ctx.app);
    const payload = { ...config, jobDescription: 'We run Go services on Kubernetes with Kafka.' };
    const res = await ctx.app.inject({ method: 'POST', url: `/resumes/${resume.id}/blueprints`, cookies, payload });
    expect(res.json().jobMatch).toEqual({ matched: expect.arrayContaining(['Go', 'Kafka']), missing: ['Kubernetes'] });
    expect(res.json().jobDescription).toBe(payload.jobDescription);
  });
  it('rejects durations that are not offered', async () => {
    const { resume, cookies } = await signedInResume(ctx.app);
    const res = await ctx.app.inject({ method: 'POST', url: `/resumes/${resume.id}/blueprints`, cookies, payload: { ...config, durationMin: 45 } });
    expect(res.statusCode).toBe(400);
  });
});
