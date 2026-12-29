import type { Prompt } from '@prepvox/shared';
import { z } from 'zod';
import type { Config } from './config';

/** After a failure, how long to go straight to the faster model. */
const COOL_DOWN_MS = 60_000;

export class LlmError extends Error {}
/** The model did not answer usefully, but another one might. */
class ModelUnavailable extends LlmError {}
/** Not worth starting another attempt with less time than this. */
const MIN_ATTEMPT_MS = 20;

const isUnavailable = (error: unknown) =>
  error instanceof ModelUnavailable || (error instanceof DOMException && error.name === 'TimeoutError');

export type GenerateOptions<T extends z.ZodType> = {
  name: string;
  prompt: Prompt;
  schema: T;
  timeoutMs?: number;
};

export interface Llm {
  generate<T extends z.ZodType>(options: GenerateOptions<T>): Promise<z.output<T>>;
  stream(prompt: Prompt, options?: { firstTokenMs?: number }): AsyncIterable<string>;
}

type JsonSchema = { [key: string]: unknown };
const KEPT = new Set(['type', 'properties', 'items', 'enum', 'const', 'anyOf', 'description']);

/**
 * Structured-output endpoints accept only a subset of JSON Schema and want every property
 * required. Dropped limits (lengths, ranges) are still enforced when Zod parses the reply.
 */
export function toStrictSchema(schema: z.ZodType): JsonSchema {
  const walk = (node: JsonSchema): JsonSchema => {
    const out: JsonSchema = {};
    for (const [key, value] of Object.entries(node)) {
      if (!KEPT.has(key)) continue;
      if (key === 'properties') {
        out[key] = Object.fromEntries(
          Object.entries(value as Record<string, JsonSchema>).map(([k, v]) => [k, walk(v)]),
        );
      } else if (key === 'items') out[key] = walk(value as JsonSchema);
      else if (key === 'anyOf') out[key] = (value as JsonSchema[]).map(walk);
      else out[key] = value;
    }
    if (out.properties) {
      out.required = Object.keys(out.properties);
      out.additionalProperties = false;
    }
    return out;
  };
  return walk(z.toJSONSchema(schema, { io: 'input' }) as JsonSchema);
}

type LlmConfig = Pick<
  Config,
  'LLM_API_KEY' | 'LLM_BASE_URL' | 'LLM_MODEL' | 'LLM_LIVE_MODEL' | 'LLM_REASONING_EFFORT'
>;

const Completion = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
});
const Chunk = z.object({
  choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }).optional() })),
});

/** Client for any OpenAI-compatible chat endpoint. Returns null when no key is configured. */
export function createLlm(config: LlmConfig, fetchFn: typeof fetch = fetch): Llm | null {
  if (!config.LLM_API_KEY) return null;

  /** The main model is skipped until this time after it was busy, slow or out of quota. */
  let mainBusyUntil = 0;

  async function post(body: JsonSchema, signal: AbortSignal): Promise<Response> {
    const res = await fetchFn(`${config.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.LLM_API_KEY}`,
      },
      body: JSON.stringify({
        ...body,
        ...(config.LLM_REASONING_EFFORT && { reasoning_effort: config.LLM_REASONING_EFFORT }),
      }),
    });
    if (!res.ok) {
      const Failure = res.status === 429 || res.status >= 500 || res.status === 404 ? ModelUnavailable : LlmError;
      throw new Failure(`${String(body.model)} responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    return res;
  }

  async function generateWith<T extends z.ZodType>(model: string, { name, prompt, schema }: GenerateOptions<T>, timeoutMs: number): Promise<z.output<T>> {
    const signal = AbortSignal.timeout(timeoutMs);
    const messages = [
      { role: 'system', content: prompt.system },
      { role: 'user', content: prompt.user },
    ];
    let problem = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await post(
        {
          model,
          messages,
          response_format: {
            type: 'json_schema',
            json_schema: { name, strict: true, schema: toStrictSchema(schema) },
          },
        },
        signal,
      );
      const completion = Completion.safeParse(await res.json());
      if (!completion.success) throw new LlmError('LLM returned no message content.');
      const content = completion.data.choices[0]!.message.content;
      let json: unknown;
      try {
        json = JSON.parse(content);
      } catch {
        problem = 'The reply was not valid JSON.';
      }
      if (json !== undefined) {
        const parsed = schema.safeParse(json);
        if (parsed.success) return parsed.data;
        problem = z.prettifyError(parsed.error).slice(0, 1500);
      }
      messages.push(
        { role: 'assistant', content },
        { role: 'user', content: `Fix these problems and return the full JSON again:\n${problem}` },
      );
    }
    throw new LlmError(`LLM output failed validation: ${problem}`);
  }

  return {
    /** Uses the main model, or the live one while the main one is busy. Either can cover for the other. */
    async generate(options) {
      const { LLM_MODEL: main, LLM_LIVE_MODEL: live } = config;
      const deadline = Date.now() + (options.timeoutMs ?? 45_000);
      const order = Date.now() < mainBusyUntil ? [live, main] : [main, live, main];
      let failure: unknown;
      for (const [i, model] of (main === live ? [main, main] : order).entries()) {
        if (i > 0 && deadline - Date.now() < MIN_ATTEMPT_MS) break;
        try {
          // The first attempt leaves enough time for another model to finish.
          return await generateWith(model, options, Math.max(1, Math.round((deadline - Date.now()) * (i === 0 ? 0.6 : 1))));
        } catch (error) {
          if (!isUnavailable(error)) throw error;
          failure = error;
          if (model === main) mainBusyUntil = Date.now() + COOL_DOWN_MS;
        }
      }
      throw failure;
    },

    async *stream(prompt, { firstTokenMs = 5_000 } = {}) {
      const abort = new AbortController();
      const firstToken = setTimeout(() => abort.abort(new LlmError('LLM was too slow to start.')), firstTokenMs);
      const overall = setTimeout(() => abort.abort(new LlmError('LLM stream timed out.')), 20_000);
      try {
        const open = (model: string) => post(
          {
            model,
            stream: true,
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
          },
          abort.signal,
        );
        const res = await open(config.LLM_LIVE_MODEL).catch((error: unknown) => {
          if (isUnavailable(error) && config.LLM_MODEL !== config.LLM_LIVE_MODEL) return open(config.LLM_MODEL);
          throw error;
        });
        if (!res.body) throw new LlmError('LLM returned an empty stream.');
        const decoder = new TextDecoder();
        let buffer = '';
        for await (const bytes of res.body) {
          buffer += decoder.decode(bytes, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const payload = line.startsWith('data:') ? line.slice(5).trim() : '';
            if (!payload) continue;
            if (payload === '[DONE]') return;
            const text = Chunk.parse(JSON.parse(payload)).choices[0]?.delta?.content;
            if (text) {
              clearTimeout(firstToken);
              yield text;
            }
          }
        }
      } finally {
        clearTimeout(firstToken);
        clearTimeout(overall);
        abort.abort();
      }
    },
  };
}
