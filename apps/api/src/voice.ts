import type { Config } from './config';
import { AppError } from './errors';

/** Hosted speech provider. When absent, the browser's own speech APIs are used. */
export interface VoiceProvider {
  /** Opens a live transcription socket that takes 16-bit mono PCM. */
  transcribe(sampleRate: number): WebSocket;
  speak(text: string): Promise<{ contentType: string; audio: Buffer }>;
}

export function createDeepgram(
  config: Pick<Config, 'DEEPGRAM_API_KEY' | 'DEEPGRAM_TTS_MODEL'>,
  fetchFn: typeof fetch = fetch,
  openSocket: (url: string, protocols: string[]) => WebSocket = (url, protocols) => new WebSocket(url, protocols),
): VoiceProvider | null {
  const key = config.DEEPGRAM_API_KEY;
  if (!key) return null;
  async function post(path: string, body: object): Promise<Response> {
    const res = await fetchFn(`https://api.deepgram.com/v1${path}`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Token ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (!res?.ok) {
      throw new AppError(502, 'VOICE_UNAVAILABLE', `The voice service did not respond (${res?.status ?? 'network error'}). Using your browser's voice instead.`);
    }
    return res;
  }
  return {
    transcribe(sampleRate) {
      const params = new URLSearchParams({
        model: 'nova-3',
        encoding: 'linear16',
        sample_rate: String(sampleRate),
        channels: '1',
        interim_results: 'true',
        smart_format: 'true',
        endpointing: '300',
      });
      return openSocket(`wss://api.deepgram.com/v1/listen?${params}`, ['token', key]);
    },
    async speak(text) {
      const res = await post(`/speak?model=${encodeURIComponent(config.DEEPGRAM_TTS_MODEL)}&encoding=mp3`, { text });
      return { contentType: res.headers.get('content-type') ?? 'audio/mpeg', audio: Buffer.from(await res.arrayBuffer()) };
    },
  };
}
