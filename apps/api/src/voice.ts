import { z } from 'zod';
import type { Config } from './config';
import { AppError } from './errors';

/** Hosted speech provider. When absent, the browser's own speech APIs are used. */
export interface VoiceProvider {
  /** Token the browser uses to open a speech-to-text socket without seeing our key. */
  mintSttToken(): Promise<{ token: string; expiresInSec: number }>;
  speak(text: string): Promise<{ contentType: string; audio: ReadableStream<Uint8Array> }>;
}

const Grant = z.object({ access_token: z.string(), expires_in: z.number() });

export function createDeepgram(
  config: Pick<Config, 'DEEPGRAM_API_KEY' | 'DEEPGRAM_TTS_MODEL'>,
  fetchFn: typeof fetch = fetch,
): VoiceProvider | null {
  if (!config.DEEPGRAM_API_KEY) return null;
  async function post(path: string, body: object): Promise<Response> {
    const res = await fetchFn(`https://api.deepgram.com/v1${path}`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Token ${config.DEEPGRAM_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!res?.ok) {
      throw new AppError(502, 'VOICE_UNAVAILABLE', `The voice service did not respond (${res?.status ?? 'network error'}). Using your browser's voice instead.`);
    }
    return res;
  }
  return {
    async mintSttToken() {
      const grant = Grant.parse(await (await post('/auth/grant', { ttl_seconds: 30 })).json());
      return { token: grant.access_token, expiresInSec: grant.expires_in };
    },
    async speak(text) {
      const res = await post(`/speak?model=${encodeURIComponent(config.DEEPGRAM_TTS_MODEL)}&encoding=mp3`, { text });
      return { contentType: res.headers.get('content-type') ?? 'audio/mpeg', audio: res.body! };
    },
  };
}
