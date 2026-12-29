/** Speaks one sentence. Always settles, even if audio fails, so the interview cannot stall. */
type Say = (text: string, signal: AbortSignal) => Promise<void>;

/** Plays sentences in order. Later sentences are prepared while earlier ones play. */
export class Speaker {
  private queue: Promise<void> = Promise.resolve();
  private abort = new AbortController();
  private waiting = 0;

  constructor(
    private readonly prepare: (text: string, signal: AbortSignal) => () => Promise<void>,
    private readonly onActive: (speaking: boolean) => void,
  ) {}

  get busy(): boolean {
    return this.waiting > 0;
  }

  speak(text: string): void {
    const { signal } = this.abort;
    const play = this.prepare(text, signal);
    this.waiting++;
    this.queue = this.queue.then(async () => {
      if (signal.aborted) return;
      this.onActive(true);
      await play().catch(() => {});
      if (signal.aborted) return;
      if (--this.waiting === 0) this.onActive(false);
    });
  }

  cancel(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.waiting = 0;
    this.queue = Promise.resolve();
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  }
}

const sayWithBrowser: Say = (text, signal) =>
  new Promise((resolve) => {
    if (typeof speechSynthesis === 'undefined') return resolve();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
    utterance.voice = voices.find((v) => /natural|google us|samantha|aria/i.test(v.name)) ?? voices.find((v) => v.default) ?? null;
    utterance.lang = 'en-US';
    // Some browsers never fire `end`; give up a little after it should have finished.
    let giveUp = setTimeout(resolve, 3000);
    utterance.onstart = () => {
      clearTimeout(giveUp);
      giveUp = setTimeout(resolve, 3000 + text.length * 110);
    };
    const finish = () => {
      clearTimeout(giveUp);
      resolve();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    signal.addEventListener('abort', finish, { once: true });
    speechSynthesis.speak(utterance);
  });

export const prepareBrowserSpeech = (text: string, signal: AbortSignal) => () => sayWithBrowser(text, signal);

/** Fetches hosted speech straight away, and uses the browser's voice if that fails. */
export function prepareHostedSpeech(fetchAudio: (text: string, signal: AbortSignal) => Promise<Blob>) {
  return (text: string, signal: AbortSignal) => {
    const audio = fetchAudio(text, signal).catch(() => null);
    return async () => {
      const blob = await audio;
      if (signal.aborted) return;
      if (!blob) return sayWithBrowser(text, signal);
      const url = URL.createObjectURL(blob);
      try {
        await play(url, signal);
      } catch {
        await sayWithBrowser(text, signal);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
  };
}

function play(url: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error('Audio could not be played'));
    signal.addEventListener('abort', () => {
      audio.pause();
      resolve();
    }, { once: true });
    audio.play().catch(reject);
  });
}
