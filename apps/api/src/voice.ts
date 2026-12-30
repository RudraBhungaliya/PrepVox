import type { ResumeProfile } from '@prepvox/shared';
import type { Config } from './config';
import { AppError } from './errors';

/** Hosted speech provider. When absent, the browser's own speech APIs are used. */
export interface VoiceProvider {
  /** Opens a live transcription socket that takes 16-bit mono PCM. `terms` are words to listen out for. */
  transcribe(sampleRate: number, terms: string[]): WebSocket;
  speak(text: string): Promise<{ contentType: string; audio: Buffer }>;
}

const MAX_TERMS = 40;
/** Names that are said differently from how they are written. */
const SAID_AS: Record<string, string> = { postgresql: 'Postgres', k8s: 'Kubernetes' };

/** Names the candidate is likely to say. Without them, "Redis" can be heard as "readies". */
export function spokenTerms(profile: ResumeProfile): string[] {
  const terms = [
    ...profile.projects.flatMap((p) => p.stack),
    ...profile.skills.flatMap((g) => g.items.map((i) => i.name)),
    ...profile.projects.map((p) => p.name),
    ...profile.experiences.map((e) => e.company),
  ].map((term) => term.replace(/\s*\(.*$/, '').trim());
  return [...new Set(terms.flatMap((term) => [term, SAID_AS[term.toLowerCase()] ?? term]))].filter((term) => term.length > 1 && term.length <= 40).slice(0, MAX_TERMS);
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
    transcribe(sampleRate, terms) {
      const params = new URLSearchParams({
        model: 'nova-3',
        encoding: 'linear16',
        sample_rate: String(sampleRate),
        channels: '1',
        interim_results: 'true',
        smart_format: 'true',
        endpointing: '300',
      });
      for (const term of terms) params.append('keyterm', term);
      return openSocket(`wss://api.deepgram.com/v1/listen?${params}`, ['token', key]);
    },
    async speak(text) {
      const res = await post(`/speak?model=${encodeURIComponent(config.DEEPGRAM_TTS_MODEL)}&encoding=mp3`, { text });
      return { contentType: res.headers.get('content-type') ?? 'audio/mpeg', audio: Buffer.from(await res.arrayBuffer()) };
    },
  };
}
