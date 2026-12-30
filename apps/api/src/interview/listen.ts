import type { VoiceProvider } from '../voice';

/** The browser's end of the socket. */
type Client = {
  send(data: string): void;
  close(code?: number): void;
  on(event: 'message', listener: (data: Buffer, isBinary: boolean) => void): void;
  on(event: 'close', listener: () => void): void;
};

const KEEP_ALIVE_MS = 4_000;
const CONNECT_MS = 8_000;

/**
 * Passes microphone audio to the speech service and transcripts back, so the key stays on the
 * server. Sends `{"type":"Ready"}` once audio will be heard. Returns a function that ends it.
 */
export function relaySpeech(client: Client, voice: VoiceProvider, sampleRate: number, terms: string[], maxMs: number): () => void {
  const service = voice.transcribe(sampleRate, terms);
  let lastAudio = 0;
  let over = false;

  const end = (code: number) => {
    if (over) return;
    over = true;
    clearTimeout(connecting);
    clearTimeout(limit);
    clearInterval(keepAlive);
    if (service.readyState === WebSocket.OPEN) service.send('{"type":"CloseStream"}');
    service.close();
    client.close(code);
  };
  const connecting = setTimeout(() => end(1011), CONNECT_MS);
  const limit = setTimeout(() => end(1000), maxMs);
  // The service hangs up after about 10 seconds without audio, as when the interviewer speaks.
  const keepAlive = setInterval(() => {
    if (service.readyState === WebSocket.OPEN && Date.now() - lastAudio > KEEP_ALIVE_MS) service.send('{"type":"KeepAlive"}');
  }, KEEP_ALIVE_MS);

  service.onopen = () => {
    clearTimeout(connecting);
    client.send('{"type":"Ready"}');
  };
  service.onmessage = ({ data }) => {
    if (!over) client.send(String(data));
  };
  service.onerror = () => end(1011);
  service.onclose = () => end(1011);
  client.on('message', (data, isBinary) => {
    if (!isBinary || service.readyState !== WebSocket.OPEN) return;
    lastAudio = Date.now();
    service.send(new Uint8Array(data));
  });
  client.on('close', () => end(1000));
  return () => end(1000);
}
