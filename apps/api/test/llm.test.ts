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
