export class MicrophoneError extends Error {}

/** Owns the microphone for one interview and reports its level for the visualiser. */
export class Microphone {
  private readonly samples: Uint8Array<ArrayBuffer>;

  private constructor(
    readonly stream: MediaStream,
    readonly context: AudioContext,
    readonly source: MediaStreamAudioSourceNode,
    private readonly analyser: AnalyserNode,
  ) {
    this.samples = new Uint8Array(analyser.fftSize);
  }

  static async open(): Promise<Microphone> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicrophoneError('This browser cannot use a microphone here. You can type your answers.');
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      const denied = error instanceof DOMException && error.name === 'NotAllowedError';
      throw new MicrophoneError(
        denied
          ? 'Microphone access is blocked. Allow it in your browser’s address bar, or type your answers.'
          : 'We could not find a working microphone. Connect one, or type your answers.',
      );
    }
    const context = new AudioContext();
    await context.resume();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    return new Microphone(stream, context, source, analyser);
  }

  /** Loudness from 0 to 1. */
  level(): number {
    this.analyser.getByteTimeDomainData(this.samples);
    let sum = 0;
    for (const s of this.samples) sum += ((s - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sum / this.samples.length) * 5);
  }

  close(): void {
    for (const track of this.stream.getTracks()) track.stop();
    void this.context.close();
  }
}
