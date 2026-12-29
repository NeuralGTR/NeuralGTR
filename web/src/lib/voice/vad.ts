/**
 * Voice activity detection for voice mode (docs/product/web.md#voice-mode): Silero VAD v6 (MIT, 2.3 MB),
 * the speech detector most voice assistants use, run with ONNX Runtime Web (WebAssembly) in a
 * Web Worker. It gives each 32 ms microphone frame a speech probability, which tells a voice from
 * a keyboard, a fan, a door or music; loudness alone can't (measured: noise bursts started a turn
 * in 11 of 11 noisy test clips with loudness, 0 of 11 with Silero).
 *
 * The library and model come from the library mirror (lib/cdn.ts, jsDelivr by default; versioned URLs, kept by the browser's HTTP cache);
 * the audio never leaves the browser. When it can't load, voice mode keeps the loudness endpointer.
 */

import { cdnUrl } from "@/lib/cdn";

const ORT_URL = cdnUrl("npm/onnxruntime-web@1.31.1/dist/ort.wasm.min.mjs");
export const VAD_MODEL_URL = cdnUrl("npm/@ricky0123/vad-web@0.0.31/dist/silero_vad_v6.onnx");

/** Samples per frame Silero takes at 16 kHz, and the tail of the previous frame it also sees. */
export const VAD_FRAME = 512;
const CONTEXT = 64;

const WORKER = `
let session = null, ort = null, state = null, sr = null, context = new Float32Array(${CONTEXT});
async function load() {
  ort = await import("${ORT_URL}");
  ort.env.wasm.numThreads = 1;
  const model = await (await fetch("${VAD_MODEL_URL}")).arrayBuffer();
  session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  sr = new ort.Tensor("int64", [16000n]);
  reset();
}
function reset() {
  state = new ort.Tensor("float32", new Float32Array(256), [2, 1, 128]);
  context = new Float32Array(${CONTEXT});
}
const ready = load().then(() => self.postMessage({ type: "ready" }), (e) => self.postMessage({ type: "failed", error: String(e && e.message || e) }));
self.onmessage = async (e) => {
  await ready;
  if (!session) return;
  if (e.data === "reset") return reset();
  const { id, frame } = e.data;
  try {
    const x = new Float32Array(${CONTEXT} + frame.length);
    x.set(context);
    x.set(frame, ${CONTEXT});
    context = frame.slice(-${CONTEXT});
    const out = await session.run({ input: new ort.Tensor("float32", x, [1, x.length]), state, sr });
    state = out.stateN;
    self.postMessage({ id, prob: out.output.data[0] });
  } catch (err) {
    self.postMessage({ id, prob: -1 });
  }
};`;

export interface Vad {
  /** Speech probability (0-1) of one 512-sample frame at 16 kHz. Frames must come in order. */
  prob(frame: Float32Array): Promise<number>;
  /** Forget what it heard (a new session). */
  reset(): void;
  close(): void;
}

/** Loads Silero VAD; null when the browser can't run it (no workers, no WebAssembly, offline). */
export function loadVad(timeoutMs = 15_000): Promise<Vad | null> {
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
      worker = new Worker(url, { type: "module" });
      URL.revokeObjectURL(url);
    } catch {
      return resolve(null);
    }
    let seq = 0;
    const pending = new Map<number, (p: number) => void>();
    const vad: Vad = {
      prob(frame) {
        const id = ++seq;
        const copy = frame.slice(); // the mic keeps the original
        return new Promise((res) => {
          pending.set(id, res);
          worker.postMessage({ id, frame: copy }, [copy.buffer]);
        });
      },
      reset: () => worker.postMessage("reset"),
      close: () => {
        worker.terminate();
        for (const res of pending.values()) res(-1);
        pending.clear();
      },
    };
    const timer = setTimeout(() => {
      worker.terminate();
      resolve(null);
    }, timeoutMs);
    worker.onmessage = (e: MessageEvent<{ type?: string; id?: number; prob?: number }>) => {
      const d = e.data;
      if (d.type === "ready") {
        clearTimeout(timer);
        return resolve(vad);
      }
      if (d.type === "failed") {
        clearTimeout(timer);
        worker.terminate();
        return resolve(null);
      }
      const res = pending.get(d.id ?? -1);
      pending.delete(d.id ?? -1);
      res?.(d.prob ?? -1);
    };
    worker.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
  });
}
