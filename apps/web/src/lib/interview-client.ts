import {
  ServerMessage,
  takeSentences,
  type Capabilities,
  type ClientMessage,
  type InterviewerState,
  type SessionMode,
  type TranscriptTurn,
} from '@prepvox/shared';
import { ApiError, api, json, messageOf, rawRequest } from './api';
import { Microphone } from './voice/microphone';
import { canRecognizeInBrowser, createBrowserRecognizer, createDeepgramRecognizer, type Recognizer } from './voice/recognizer';
import { Speaker, prepareBrowserSpeech, prepareHostedSpeech } from './voice/speaker';

export type Snapshot = {
  connection: 'idle' | 'connecting' | 'live' | 'reconnecting' | 'lost' | 'ended';
  state: InterviewerState;
  mode: SessionMode;
  transcript: TranscriptTurn[];
  /** The interviewer's reply while it is still streaming. */
  partial: string;
  /** What the candidate has said so far in this turn. */
  heard: string;
  muted: boolean;
  pushToTalk: boolean;
  holding: boolean;
  /** A pause was noticed and the answer is about to be sent. */
  sendingSoon: boolean;
  /** Clock time when the planned length runs out. */
  endsAt: number | null;
  notice: string | null;
  error: string | null;
};

const PAUSE_MS = 1000;
/** Silence after which an answer is sent. Short answers wait longer, as people often pause to think. */
const SEND_AFTER_MS = 2400;
const SEND_SHORT_AFTER_MS = 4000;
const RECONNECT_MS = [500, 1000, 2000, 4000, 8000];

/** Runs the browser side of an interview: socket, turn-taking, speech in and speech out. */
export class InterviewClient {
  private snapshot: Snapshot;
  private readonly listeners = new Set<() => void>();
  private socket: WebSocket | null = null;
  private mic: Microphone | null = null;
  private recognizer: Recognizer | null = null;
  private readonly speaker: Speaker;
  private pending: Extract<ClientMessage, { type: 'candidate_turn' }> | null = null;
  private streaming = { turnId: '', buffer: '' };
  private finals = '';
  private interim = '';
  private speechStart = 0;
  private speechEnd = 0;
  private silence: ReturnType<typeof setTimeout>[] = [];
  private heartbeat: ReturnType<typeof setInterval> | undefined;
  private attempts = 0;
  private closing = false;
  private disposed = false;
  private greeted = false;

  constructor(
    private readonly sessionId: string,
    private readonly capabilities: Capabilities,
    mode: SessionMode,
  ) {
    this.snapshot = {
      connection: 'idle',
      state: 'THINKING',
      mode,
      transcript: [],
      partial: '',
      heard: '',
      muted: false,
      pushToTalk: false,
      holding: false,
      sendingSoon: false,
      endsAt: null,
      notice: null,
      error: null,
    };
    const prepare =
      capabilities.tts === 'deepgram'
        ? prepareHostedSpeech(async (text, signal) =>
            (await rawRequest(`/sessions/${sessionId}/voice/speak`, { ...json('POST', { text }), signal })).blob(),
          )
        : prepareBrowserSpeech;
    this.speaker = new Speaker(prepare, (speaking) => (speaking ? this.set({ state: 'SPEAKING' }) : this.afterSpeech()));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  getSnapshot = () => this.snapshot;
  level = () => this.mic?.level() ?? 0;

  /** Call from a click, so the browser allows audio. */
  async join(): Promise<void> {
    this.set({ connection: 'connecting', error: null, notice: null });
    if (this.snapshot.mode === 'VOICE' && !(await this.openVoice())) this.set({ mode: 'TEXT_FALLBACK' });
    if (!this.disposed) await this.connect();
  }

  async setMode(mode: SessionMode): Promise<void> {
    if (mode === this.snapshot.mode) return;
    if (mode === 'VOICE' && !(await this.openVoice())) return;
    this.clearHeard();
    this.set({ mode, notice: null });
    this.post({ type: 'set_mode', mode });
    if (mode === 'TEXT_FALLBACK') {
      this.closeVoice();
      if (this.speaker.busy) this.skipSpeech();
    }
    this.updateListening();
  }

  setMuted(muted: boolean): void {
    this.set({ muted });
    if (muted) this.clearTimers();
    this.updateListening();
  }

  setPushToTalk(pushToTalk: boolean): void {
    this.clearHeard();
    this.set({ pushToTalk, holding: false });
    this.updateListening();
  }

  hold(holding: boolean): void {
    const s = this.snapshot;
    if (!s.pushToTalk || s.holding === holding) return;
    if (holding) {
      this.clearTimers();
      if (s.state === 'SPEAKING') this.skipSpeech();
      this.set({ holding: true });
      this.updateListening();
    } else {
      this.set({ holding: false });
      // Keep listening briefly: the last words arrive after the key is released.
      this.silence = [setTimeout(() => this.sendHeard(), 700)];
    }
  }

  /** Cuts the interviewer off so the candidate can answer. */
  skipSpeech(): void {
    this.speaker.cancel();
    this.afterSpeech();
  }

  sendHeard = (): void => {
    const text = this.heard();
    if (!text) return this.updateListening();
    const durationMs = Math.max(0, this.speechEnd - this.speechStart);
    this.answer(text, this.recognizer ? { durationMs, provider: this.recognizer.provider } : null);
  };

  sendText(text: string): void {
    if (text.trim()) this.answer(text.trim(), null);
  }

  async end(): Promise<void> {
    this.closing = true;
    this.speaker.cancel();
    this.closeVoice();
    try {
      await api.endSession(this.sessionId);
      this.finish();
    } catch (error) {
      // It never started, so there is nothing to end. The report page offers a way back in.
      if (error instanceof ApiError && error.status === 409) return this.finish();
      this.closing = false;
      this.set({ error: messageOf(error) });
    }
  }

  dispose(): void {
    this.disposed = true;
    this.speaker.cancel();
    this.closeVoice();
    clearInterval(this.heartbeat);
    this.socket?.close();
  }

  // --- Connection ---------------------------------------------------------

  private async connect(): Promise<void> {
    let ticket: string;
    try {
      ({ ticket } = await api.ticket(this.sessionId));
    } catch (error) {
      if (this.disposed) return;
      if (error instanceof ApiError && error.status === 409) return this.finish();
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) {
        return this.set({ connection: 'lost', error: error.message });
      }
      return this.retry();
    }
    if (this.disposed) return;
    const socket = new WebSocket(`${process.env.NEXT_PUBLIC_WS_URL}/live?ticket=${encodeURIComponent(ticket)}`);
    this.socket = socket;
    let fatal = false;
    socket.onmessage = ({ data }) => {
      const message = ServerMessage.safeParse(JSON.parse(String(data)));
      if (!message.success) return;
      if (message.data.type === 'error' && !message.data.recoverable) fatal = true;
      this.receive(message.data);
    };
    socket.onclose = () => {
      clearInterval(this.heartbeat);
      if (!fatal && !this.disposed && !this.closing && this.socket === socket) this.retry();
    };
    this.heartbeat = setInterval(() => this.post({ type: 'ping' }), 20_000);
  }

  private retry(): void {
    this.recognizer?.pause();
    const delay = RECONNECT_MS[this.attempts++];
    if (delay === undefined) {
      this.attempts = 0;
      return this.set({ connection: 'lost', error: 'We lost the connection. Your answers so far are saved.' });
    }
    this.set({ connection: 'reconnecting' });
    setTimeout(() => !this.disposed && void this.connect(), delay);
  }

  private post(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private receive(message: ServerMessage): void {
    switch (message.type) {
      case 'ready': {
        this.attempts = 0;
        const last = message.transcript.at(-1);
        this.set({ connection: 'live', error: null, transcript: message.transcript, partial: '', endsAt: Date.now() + message.remainingMs });
        this.streaming = { turnId: '', buffer: '' };
        if (this.pending && !message.transcript.some((t) => t.id === this.pending!.id)) this.post(this.pending);
        else this.pending = null;
        const awaitingReply = this.pending !== null || last?.role !== 'INTERVIEWER';
        this.set({ state: awaitingReply ? 'THINKING' : 'LISTENING' });
        // After a page reload, ask the open question again.
        if (!awaitingReply && !this.greeted) this.say(last!.content);
        else this.updateListening();
        this.greeted = true;
        return;
      }
      case 'thinking':
        return this.set({ state: 'THINKING' });
      case 'interviewer_delta': {
        if (this.streaming.turnId !== message.turnId) this.streaming = { turnId: message.turnId, buffer: '' };
        this.set({ partial: this.snapshot.partial + message.text });
        const { sentences, rest } = takeSentences(this.streaming.buffer + message.text);
        this.streaming.buffer = rest;
        for (const sentence of sentences) this.speakAloud(sentence);
        return;
      }
      case 'turn': {
        this.pending = null;
        const streamed = this.streaming.turnId === message.turn.id;
        this.closing = message.final;
        this.set({ transcript: [...this.snapshot.transcript, message.turn], partial: '', endsAt: Date.now() + message.remainingMs });
        if (streamed) this.speakAloud(this.streaming.buffer);
        this.streaming = { turnId: '', buffer: '' };
        if (!streamed) this.say(message.turn.content);
        else if (!this.speaker.busy) this.afterSpeech();
        return;
      }
      case 'ended':
        this.closing = true;
        if (!this.speaker.busy) this.finish();
        return;
      case 'error':
        if (message.recoverable) this.socket?.close();
        else this.set({ connection: 'lost', error: message.message });
    }
  }

  private finish(): void {
    this.closeVoice();
    this.set({ connection: 'ended' });
  }

  // --- Turn-taking --------------------------------------------------------

  private answer(text: string, audioMeta: { durationMs: number; provider: Recognizer['provider'] } | null): void {
    if (this.snapshot.state !== 'LISTENING' || this.pending) return;
    const id = crypto.randomUUID();
    this.pending = { type: 'candidate_turn', id, text: text.slice(0, 6000), audioMeta };
    this.clearHeard();
    const turn: TranscriptTurn = { id, role: 'CANDIDATE', content: text, questionNodeId: null, timestampMs: 0, audioMeta };
    this.set({ state: 'THINKING', transcript: [...this.snapshot.transcript, turn] });
    this.updateListening();
    this.post(this.pending);
  }

  private say(content: string): void {
    const { sentences, rest } = takeSentences(content);
    for (const sentence of [...sentences, rest]) this.speakAloud(sentence);
    if (!this.speaker.busy) this.afterSpeech();
  }

  private speakAloud(sentence: string): void {
    if (this.snapshot.mode === 'VOICE' && sentence.trim()) this.speaker.speak(sentence.trim());
  }

  private afterSpeech(): void {
    // More of this reply is still on its way.
    if (this.snapshot.partial) return this.set({ state: 'THINKING' });
    if (this.closing) return this.finish();
    if (this.pending) return;
    this.set({ state: 'LISTENING' });
    this.updateListening();
  }

  private updateListening(): void {
    const { state, muted, mode, pushToTalk, holding, connection } = this.snapshot;
    const listen = connection === 'live' && mode === 'VOICE' && state === 'LISTENING' && !muted && (!pushToTalk || holding);
    if (listen) this.recognizer?.resume();
    else this.recognizer?.pause();
  }

  private heard(): string {
    return `${this.finals} ${this.interim}`.trim();
  }

  private onText = (final: string, interim: string): void => {
    if (this.snapshot.state !== 'LISTENING') return;
    if (!this.heard()) this.speechStart = Date.now();
    this.speechEnd = Date.now();
    if (final) this.finals = `${this.finals} ${final}`.trim();
    this.interim = interim;
    const heard = this.heard();
    this.set({ heard, sendingSoon: false });
    if (this.snapshot.pushToTalk) return;
    this.clearTimers();
    const wait = heard.split(/\s+/).length < 6 ? SEND_SHORT_AFTER_MS : SEND_AFTER_MS;
    this.silence = [setTimeout(() => this.set({ sendingSoon: true }), PAUSE_MS), setTimeout(this.sendHeard, wait)];
  };

  private clearTimers(): void {
    for (const timer of this.silence) clearTimeout(timer);
    this.silence = [];
    if (this.snapshot.sendingSoon) this.set({ sendingSoon: false });
  }

  private clearHeard(): void {
    this.clearTimers();
    this.finals = '';
    this.interim = '';
    this.set({ heard: '', sendingSoon: false });
  }

  // --- Voice --------------------------------------------------------------

  private async openVoice(): Promise<boolean> {
    if (this.recognizer) return true;
    const events = {
      onText: this.onText,
      onFailure: (notice: string) => {
        void this.setMode('TEXT_FALLBACK').then(() => this.set({ notice }));
      },
    };
    try {
      this.mic = await Microphone.open();
      if (this.capabilities.stt === 'deepgram') {
        const url = async (sampleRate: number) => {
          const { ticket } = await api.ticket(this.sessionId);
          return `${process.env.NEXT_PUBLIC_WS_URL}/listen?${new URLSearchParams({ ticket, sampleRate: String(sampleRate) })}`;
        };
        this.recognizer = await createDeepgramRecognizer(this.mic, url, events).catch(() => null);
      }
      if (!this.recognizer) {
        if (!canRecognizeInBrowser()) throw new Error('This browser cannot turn speech into text. You can type your answers, or use Chrome or Edge.');
        this.recognizer = createBrowserRecognizer(events);
      }
      if (this.disposed) this.closeVoice();
      return !this.disposed;
    } catch (error) {
      this.closeVoice();
      this.set({ notice: error instanceof Error ? error.message : 'Voice is not available. You can type your answers.' });
      return false;
    }
  }

  private closeVoice(): void {
    this.clearTimers();
    this.recognizer?.close();
    this.recognizer = null;
    this.mic?.close();
    this.mic = null;
  }

  private set(patch: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    if (!this.disposed) for (const listener of this.listeners) listener();
  }
}
