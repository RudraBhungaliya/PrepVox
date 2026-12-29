import type { AudioMeta } from '@prepvox/shared';
import type { Microphone } from './microphone';

export type RecognizerEvents = {
  /** `final` text will not change; `interim` replaces the previous interim text. */
  onText: (final: string, interim: string) => void;
  /** Recognition cannot continue. */
  onFailure: (message: string) => void;
};

export interface Recognizer {
  readonly provider: AudioMeta['provider'];
  resume(): void;
  /** Stops listening while the interviewer speaks or the mic is muted. */
  pause(): void;
  close(): void;
}

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type BrowserRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: (event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start(): void;
  abort(): void;
};

function browserRecognition(): (new () => BrowserRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, (new () => BrowserRecognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const canRecognizeInBrowser = () => browserRecognition() !== null;

export function createBrowserRecognizer(events: RecognizerEvents): Recognizer {
  const Recognition = browserRecognition();
  if (!Recognition) throw new Error('Speech recognition is not supported');
  let listening = false;
  let current: BrowserRecognition | null = null;
  let quickEnds = 0;

  const begin = () => {
    const recognition = new Recognition();
    const startedAt = Date.now();
    current = recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language.startsWith('en') ? navigator.language : 'en-US';
    recognition.onresult = (event) => {
      if (current !== recognition) return;
      quickEnds = 0;
      let final = '';
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) final += result[0].transcript;
        else interim += result[0].transcript;
      }
      events.onText(final.trim(), interim.trim());
    };
    recognition.onerror = ({ error }) => {
      if (current !== recognition || error === 'no-speech' || error === 'aborted') return;
      listening = false;
      events.onFailure(
        error === 'not-allowed' || error === 'service-not-allowed'
          ? 'Your browser blocked speech recognition. You can type your answers.'
          : 'Speech recognition stopped working. You can type your answers.',
      );
    };
    // Browsers end recognition after a silence; carry on until told to pause.
    recognition.onend = () => {
      if (current !== recognition) return;
      current = null;
      if (!listening) return;
      if (Date.now() - startedAt < 1000 && ++quickEnds > 5) {
        listening = false;
        return events.onFailure('Speech recognition keeps stopping. You can type your answers.');
      }
      setTimeout(() => listening && !current && begin(), 150);
    };
    recognition.start();
  };

  const stop = () => {
    listening = false;
    const recognition = current;
    current = null;
    recognition?.abort();
  };
  return {
    provider: 'browser',
    resume() {
      if (listening) return;
      listening = true;
      if (!current) begin();
    },
    pause: stop,
    close: stop,
  };
}

type DeepgramMessage = {
  type: string;
  is_final?: boolean;
  channel?: { alternatives?: { transcript?: string }[] };
};

/** Streams PCM to Deepgram over a socket opened with a short-lived token. */
export async function createDeepgramRecognizer(
  mic: Microphone,
  mintToken: () => Promise<string>,
  events: RecognizerEvents,
): Promise<Recognizer> {
  await mic.context.audioWorklet.addModule('/pcm-worklet.js');
  const worklet = new AudioWorkletNode(mic.context, 'pcm', { numberOfOutputs: 0 });
  mic.source.connect(worklet);

  let listening = false;
  let closed = false;
  let retries = 0;
  let socket: WebSocket;

  const open = async () => {
    const params = new URLSearchParams({
      model: 'nova-3',
      encoding: 'linear16',
      sample_rate: String(mic.context.sampleRate),
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      endpointing: '300',
    });
    const ws = new WebSocket(`wss://api.deepgram.com/v1/listen?${params}`, ['bearer', await mintToken()]);
    socket = ws;
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('Could not reach the speech service'));
    });
    ws.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as DeepgramMessage;
      if (message.type !== 'Results' || !listening) return;
      retries = 0;
      const text = message.channel?.alternatives?.[0]?.transcript ?? '';
      if (text) events.onText(message.is_final ? text : '', message.is_final ? '' : text);
    };
    ws.onclose = () => {
      if (closed) return;
      if (retries++ < 3) open().catch(() => events.onFailure('The speech service disconnected. You can type your answers.'));
      else events.onFailure('The speech service disconnected. You can type your answers.');
    };
  };
  await open();

  worklet.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
    if (listening && socket.readyState === WebSocket.OPEN) socket.send(data);
  };
  // The service closes a socket that receives nothing for about 10 seconds.
  const keepAlive = setInterval(() => {
    if (!listening && socket.readyState === WebSocket.OPEN) socket.send('{"type":"KeepAlive"}');
  }, 4000);

  return {
    provider: 'deepgram',
    resume: () => void (listening = true),
    pause: () => void (listening = false),
    close() {
      closed = true;
      clearInterval(keepAlive);
      worklet.disconnect();
      if (socket.readyState === WebSocket.OPEN) socket.send('{"type":"CloseStream"}');
      socket.close();
    },
  };
}
