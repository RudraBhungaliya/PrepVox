import { EvaluationDraft, ResumeProfile } from '@prepvox/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createLlm, toStrictSchema } from '../src/llm';

const config = {
  LLM_API_KEY: 'k',
  LLM_BASE_URL: 'https://llm.test/v1/',
  LLM_MODEL: 'big',
  LLM_LIVE_MODEL: 'fast',
  LLM_REASONING_EFFORT: undefined,
};
const prompt = { system: 's', user: 'u' };
const completion = (content: string) => Response.json({ choices: [{ message: { content } }] });

describe('generate', () => {
  it('asks once more with the validation error, then succeeds', async () => {
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(completion('{"n":"no"}'))
      .mockResolvedValueOnce(completion('{"n":2}'));
    const llm = createLlm(config, fetchFn)!;
    await expect(llm.generate({ name: 'x', prompt, schema: z.object({ n: z.number() }) })).resolves.toEqual({ n: 2 });
    expect(fetchFn.mock.calls[0]![0]).toBe('https://llm.test/v1/chat/completions');
    expect(String(fetchFn.mock.calls[1]![1]!.body)).toContain('Fix these problems');
  });
  it('gives up after two invalid replies', async () => {
    const llm = createLlm(config, async () => completion('nope'))!;
    await expect(llm.generate({ name: 'x', prompt, schema: z.object({}) })).rejects.toThrow(/validation/);
  });
});

describe('when the main model is unavailable', () => {
  const schema = z.object({ n: z.number() });
  const modelOf = (init?: RequestInit) => JSON.parse(String(init!.body)).model as string;

  it.each([429, 503])('uses the live model after a %s, and keeps to it for a while', async (status) => {
    const asked: string[] = [];
    const llm = createLlm(config, async (_url, init) => {
      asked.push(modelOf(init));
      return modelOf(init) === 'big' ? new Response('busy', { status }) : completion('{"n":1}');
    })!;
    await expect(llm.generate({ name: 'x', prompt, schema })).resolves.toEqual({ n: 1 });
    await llm.generate({ name: 'x', prompt, schema });
    expect(asked).toEqual(['big', 'fast', 'fast']);
  });
  it('uses the live model when the main one hangs', async () => {
    const llm = createLlm(config, (_url, init) =>
      modelOf(init) === 'fast'
        ? Promise.resolve(completion('{"n":1}'))
        : new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))))!;
    await expect(llm.generate({ name: 'x', prompt, schema, timeoutMs: 100 })).resolves.toEqual({ n: 1 });
  });
  it('goes back to the main model when both are briefly busy', async () => {
    const replies = [new Response('', { status: 503 }), new Response('', { status: 503 }), completion('{"n":3}')];
    const llm = createLlm(config, async () => replies.shift()!)!;
    await expect(llm.generate({ name: 'x', prompt, schema })).resolves.toEqual({ n: 3 });
  });
  it('retries the live model when the main one is out of quota for the day', async () => {
    const asked: string[] = [];
    let busy = 1;
    const llm = createLlm(config, async (_url, init) => {
      asked.push(modelOf(init));
      if (modelOf(init) === 'big') return new Response('quota', { status: 429 });
      return busy-- > 0 ? new Response('busy', { status: 503 }) : completion('{"n":4}');
    })!;
    await expect(llm.generate({ name: 'x', prompt, schema, timeoutMs: 2_000 })).resolves.toEqual({ n: 4 });
    expect(asked).toEqual(['big', 'fast', 'big', 'fast']);
    await llm.generate({ name: 'x', prompt, schema });
    expect(asked.at(-1)).toBe('fast');
    expect(asked).toHaveLength(5);
  });
  it('streams from the main model when the live one is busy', async () => {
    const llm = createLlm(config, async (_url, init) =>
      modelOf(init) === 'fast' ? new Response('', { status: 503 }) : new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n'))!;
    let text = '';
    for await (const part of llm.stream(prompt)) text += part;
    expect(text).toBe('Hi');
  });
  it('does not retry a rejected key', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => new Response('bad key', { status: 401 }));
    await expect(createLlm(config, fetchFn)!.generate({ name: 'x', prompt, schema })).rejects.toThrow(/401/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('stream', () => {
  it('yields text split across network chunks', async () => {
    const body = 'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n';
    const bytes = new TextEncoder().encode(body);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, 20));
        c.enqueue(bytes.slice(20));
        c.close();
      },
    });
    const llm = createLlm(config, async () => new Response(stream))!;
    let text = '';
    for await (const part of llm.stream(prompt)) text += part;
    expect(text).toBe('Hello');
  });
  it('stops waiting when the first token is late', async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)));
    const llm = createLlm(config, hang)!;
    await expect(llm.stream(prompt, { firstTokenMs: 20 })[Symbol.asyncIterator]().next()).rejects.toThrow(/slow/);
  });
});

it('produces strict schemas for every structured call', () => {
  for (const schema of [ResumeProfile, EvaluationDraft]) {
    const json = toStrictSchema(schema);
    expect(json.required).toEqual(Object.keys(json.properties as object));
    expect(JSON.stringify(json)).not.toMatch(/"(default|maxLength|\$schema)"/);
  }
});

it('is disabled without a key', () => {
  expect(createLlm({ ...config, LLM_API_KEY: undefined })).toBeNull();
});
