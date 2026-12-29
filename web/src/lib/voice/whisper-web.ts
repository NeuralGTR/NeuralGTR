/**
 * Speech to text in this browser (docs/product/web.md#voice-input): Whisper (base, multilingual, MIT) run with
 * Transformers.js inside a Web Worker, for when the local Whisper server isn't running and the browser's own
 * recognizer can't be used. That is always the case in NeuralGTR Desktop: Electron has no access to the speech
 * service Chrome's recognizer sends audio to, so it fails with "network". The library comes from the library mirror (lib/cdn.ts)
 * and the model (about 80 MB on WebAssembly, the first time only) from Hugging Face, kept in the origin's private
 * file system like Kokoro's (lib/voice/tts.ts); the audio itself never leaves the device.
 */

import { cdnUrl } from "@/lib/cdn";

export const TRANSFORMERS_URL = cdnUrl("npm/@huggingface/transformers@3.7.1/dist/transformers.min.js");
export const WHISPER_MODEL = "onnx-community/whisper-base";

const WORKER = `
const OPFS_DIR = "whisper-cache";
const fileName = (key) => String(key && key.url ? key.url : key).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-200);
async function dir() { return (await navigator.storage.getDirectory()).getDirectoryHandle(OPFS_DIR, { create: true }); }
const realOpen = caches.open.bind(caches);
caches.open = async (name) => {
  const cache = await realOpen(name);
  if (name !== "transformers-cache") return cache;
  return {
    async match(key) {
      try {
        const file = await (await (await dir()).getFileHandle(fileName(key))).getFile();
        if (file.size) return new Response(file, { headers: { "Content-Length": String(file.size) } });
      } catch {}
      return cache.match(key);
    },
    async put(key, response) {
      try {
        const data = new Uint8Array(await response.clone().arrayBuffer());
        const handle = await (await dir()).getFileHandle(fileName(key), { create: true });
        const w = await handle.createWritable();
        await w.write(data);
        await w.close();
      } catch {
        return cache.put(key, response).catch(() => {});
      }
    },
  };
};
let ready = null;
async function load() {
  const { pipeline } = await import("${TRANSFORMERS_URL}");
  const progress = (p) => {
    if (p.status === "progress" && /\\.onnx$/.test(p.file || "") && p.total) self.postMessage({ type: "progress", loaded: p.loaded, total: p.total });
  };
  if (self.navigator.gpu) {
    try {
      return await pipeline("automatic-speech-recognition", "${WHISPER_MODEL}", {
        device: "webgpu",
        dtype: { encoder_model: "fp32", decoder_model_merged: "q4" },
        progress_callback: progress,
      });
    } catch {}
  }
  return pipeline("automatic-speech-recognition", "${WHISPER_MODEL}", { device: "wasm", dtype: "q8", progress_callback: progress });
}
self.onmessage = async (e) => {
  const { id, audio, language } = e.data;
  try {
    ready ??= load();
    const asr = await ready;
    if (!audio || !audio.length) return self.postMessage({ id, text: "" });
    const out = await asr(audio, { task: "transcribe", chunk_length_s: 30, stride_length_s: 5, ...(language ? { language } : {}) });
    self.postMessage({ id, text: String((Array.isArray(out) ? out[0] : out)?.text ?? "") });
  } catch (err) {
    ready = null;
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
};`;

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>();
let progressCb: ((share: number) => void) | null = null;

function post(audio: Float32Array, language: string): Promise<string> {
  if (!worker) {
    const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
    worker = new Worker(url, { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id?: number; type?: string; text?: string; error?: string; loaded?: number; total?: number }>) => {
      const d = e.data;
      if (d.type === "progress") return void (d.total && progressCb?.(Math.min(1, (d.loaded ?? 0) / d.total)));
      const p = pending.get(d.id ?? -1);
      pending.delete(d.id ?? -1);
      if (!p) return;
      if (typeof d.text === "string") p.resolve(d.text);
      else p.reject(new Error(`On-device speech recognition failed: ${d.error ?? "unknown error"}`));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(`On-device speech recognition couldn't start: ${e.message || "the worker failed"}.`));
      pending.clear();
      worker = null;
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, audio, language: language === "auto" ? null : language }, audio.length ? [audio.buffer] : []);
  });
}

/** Whether this browser can run Whisper itself (WebAssembly, module workers, the private file system). */
export function webWhisperSupported(): boolean {
  return typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" && typeof navigator !== "undefined" && !!navigator.storage?.getDirectory;
}

/** Starts loading the model in the background (the mic was turned on), so the first words don't wait for it. */
export function warmUpWhisper(onProgress?: (share: number) => void): void {
  if (onProgress) progressCb = onProgress;
  post(new Float32Array(0), "auto").catch(() => {});
}

/** 16 kHz mono samples to text, on this device. `language`: a code, or "auto" to detect it. */
export async function transcribeOnDevice(samples16k: Float32Array, language = "auto", onProgress?: (share: number) => void): Promise<string> {
  if (onProgress) progressCb = onProgress;
  return (await post(new Float32Array(samples16k), language)).trim();
}
