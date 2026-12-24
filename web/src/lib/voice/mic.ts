/**
 * The microphone for voice mode: opened once per voice session (not once per turn, which cost
 * a permission check, a new audio graph and the first syllable every time), mono, with the
 * browser's echo cancellation, noise suppression and gain control, captured as raw samples at
 * 16 kHz, what Whisper reads. No MediaRecorder: no compressing to Opus and decoding it again.
 * The last two minutes are kept, so a turn can start a little before speech was detected.
 * Each frame also gets a speech probability from Silero VAD (lib/voice/vad.ts) once it has loaded.
 */

import { keepSound } from "@/lib/voice/kept-sound";
import { loadVad, type Vad } from "@/lib/voice/vad";
import { rms } from "@/lib/voice/voice";

/** Samples posted per message from the audio thread: 32 ms at 16 kHz. */
const FRAME = 512;

const WORKLET = `
class NeuralGtrTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${FRAME}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(${FRAME}); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor("neuralgtr-tap", NeuralGtrTap);`;

export interface Mic {
  /** Sample rate of what `slice` returns (16000, or the device's rate where the browser can't convert). */
  rate: number;
  /** Samples captured so far (a position for `slice`). */
  readonly position: number;
  /**
   * Called with the loudness (RMS) of every frame, its time and, once the VAD model has loaded,
   * its speech probability (undefined before that or where it can't run). Returns an unsubscribe.
   */
  onFrame(cb: (level: number, t: number, prob?: number) => void): () => void;
  /** The samples between two positions (older than two minutes are gone). */
  slice(from: number, to?: number): Float32Array;
  close(): void;
}

/** Opens the microphone. Throws NotAllowedError when the user blocks it. */
export async function openMic(): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  let ctx: AudioContext;
  let source: MediaStreamAudioSourceNode;
  try {
    // Chrome and Safari resample the mic into a 16 kHz graph; Firefox refuses a rate that differs from the device's.
    ctx = new AudioContext({ sampleRate: 16000 });
    source = ctx.createMediaStreamSource(stream);
  } catch {
    ctx = new AudioContext();
    source = ctx.createMediaStreamSource(stream);
  }
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const tap = new AudioWorkletNode(ctx, "neuralgtr-tap", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1 });
  source.connect(tap);
  await ctx.resume();

  const rate = ctx.sampleRate;
  const kept = keepSound(rate);
  const listeners = new Set<(level: number, t: number, prob?: number) => void>();
  const emit = (level: number, t: number, prob?: number) => {
    for (const cb of listeners) cb(level, t, prob);
  };
  // Silero runs at 16 kHz only; where the browser can't give us that (Firefox), loudness decides.
  let vad: Vad | null = null;
  let closed = false;
  if (rate === 16000)
    void loadVad().then((v) => {
      if (closed) v?.close();
      else vad = v;
    });
  let queue: Promise<void> = Promise.resolve();
  tap.port.onmessage = (e: MessageEvent<Float32Array>) => {
    const frame = e.data;
    kept.push(frame);
    const level = rms(frame);
    const t = performance.now();
    const v = vad;
    if (!v) return emit(level, t);
    // In order, about a millisecond later; a failed frame (-1) falls back to loudness.
    const p = v.prob(frame);
    queue = queue.then(async () => {
      const prob = await p;
      if (!closed) emit(level, t, prob >= 0 ? prob : undefined);
    });
  };

  return {
    rate,
    get position() {
      return kept.position;
    },
    onFrame(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    slice: kept.slice,
    close() {
      closed = true;
      vad?.close();
      listeners.clear();
      tap.port.onmessage = null;
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      kept.clear();
      void ctx.close();
    },
  };
}
