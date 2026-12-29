/** Converts microphone audio to 16-bit PCM in chunks of about 50 ms. */
class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Int16Array(Math.round(sampleRate / 20));
    this.length = 0;
  }
  process([input]) {
    const channel = input[0];
    if (!channel) return true;
    for (const sample of channel) {
      const s = Math.max(-1, Math.min(1, sample));
      this.chunk[this.length++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.length === this.chunk.length) {
        this.port.postMessage(this.chunk.slice().buffer);
        this.length = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm', PcmProcessor);
