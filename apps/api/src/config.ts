import { z } from 'zod';

const DEV_SECRET = 'prepvox-local-development-secret-only';
/** Treats `KEY=` in an env file the same as leaving the key out. */
const optional = z.string().trim().optional().transform((v) => v || undefined);
const withDefault = (value: string) => optional.transform((v) => v ?? value);

const Env = z
  .object({
    NODE_ENV: withDefault('development'),
    API_HOST: withDefault('127.0.0.1'),
    API_PORT: withDefault('4000').pipe(z.coerce.number<string>().int().min(0).max(65535)),
    WEB_ORIGIN: withDefault('http://localhost:3000'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required. Copy .env.example to .env.'),
    SESSION_SECRET: withDefault(DEV_SECRET).pipe(z.string().min(32)),
    COOKIE_SECURE: optional.transform((v) => v === 'true'),
    /** Addresses whose X-Forwarded-For is believed, so limits apply to each visitor and not to a proxy. */
    TRUST_PROXY: optional,
    LLM_API_KEY: optional,
    LLM_BASE_URL: withDefault('https://generativelanguage.googleapis.com/v1beta/openai'),
    LLM_MODEL: withDefault('gemini-3.6-flash'),
    LLM_LIVE_MODEL: withDefault('gemini-3.5-flash-lite'),
    LLM_REASONING_EFFORT: optional,
    DEEPGRAM_API_KEY: optional,
    DEEPGRAM_TTS_MODEL: withDefault('aura-2-thalia-en'),
    REDIS_URL: optional,
    SMTP_URL: optional,
    MAIL_FROM: optional,
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.SESSION_SECRET !== DEV_SECRET, {
    message: 'Set SESSION_SECRET to a random string of at least 32 characters in production.',
    path: ['SESSION_SECRET'],
  })
  .refine((e) => !e.SMTP_URL === !e.MAIL_FROM, {
    message: 'Set both SMTP_URL and MAIL_FROM to send email, or neither.',
    path: ['MAIL_FROM'],
  });

export type Config = z.infer<typeof Env>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = Env.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
