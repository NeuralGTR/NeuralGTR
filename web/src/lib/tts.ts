/**
 * Text to speech for voice mode. The natural voice is Kokoro-82M (Apache-2.0), run in
 * this browser with ONNX Runtime Web inside a Web Worker: the library comes from the
 * jsDelivr CDN and the model (330 MB for WebGPU, 90 MB for WebAssembly; cached by the
 * browser) from Hugging Face, so nothing the user says or hears is sent to a speech
 * service. When Kokoro can't load, the browser's built-in speech synthesis speaks instead.
 */

import { speakableText } from "@/hooks/use-speech";
import { sentences } from "@/lib/voice";

export const KOKORO_URL = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js";
export const KOKORO_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_VOICE = "af_heart";

const WORKER = `
let ready = null;
self.onmessage = async (e) => {
  const { id, text, voice } = e.data;
  try {
    // WebGPU (fp32) is about 5x faster than real time on a laptop GPU; WebAssembly (q8) is the fallback.
    ready ??= import("${KOKORO_URL}").then(async (m) => {
      const load = (device, dtype) => m.KokoroTTS.from_pretrained("${KOKORO_MODEL}", { device, dtype });
      if (self.navigator.gpu) {
        try {
          return await load("webgpu", "fp32");
        } catch {}
      }
      return load("wasm", "q8");
    });
    const tts = await ready;
    const out = await tts.generate(text, { voice });
    self.postMessage({ id, audio: out.audio, rate: out.sampling_rate }, [out.audio.buffer]);
  } catch (err) {
    ready = null;
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
};`;

let worker: Worker | null = null;
let kokoroFailed = false;
let seq = 0;
const pending = new Map<number, { resolve: (a: { audio: Float32Array; rate: number }) => void; reject: (e: Error) => void }>();

function kokoro(text: string): Promise<{ audio: Float32Array; rate: number }> {
  if (!worker) {
    const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
    worker = new Worker(url, { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; audio?: Float32Array; rate?: number; error?: string }>) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (!p) return;
      if (e.data.audio && e.data.rate) p.resolve({ audio: e.data.audio, rate: e.data.rate });
      else p.reject(new Error(e.data.error ?? "Speech failed."));
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, text, voice: KOKORO_VOICE });
  });
}

/** Loads Kokoro ahead of the first reply (the first load downloads the model). */
export function warmUpVoice(): void {
  if (!kokoroFailed) kokoro(".").catch(() => (kokoroFailed = true));
}

function systemSpeak(text: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window) || signal.aborted) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || "en-US";
    u.onend = u.onerror = () => resolve();
    signal.addEventListener("abort", () => {
      window.speechSynthesis.cancel();
      resolve();
    });
    window.speechSynthesis.speak(u);
  });
}

let ctx: AudioContext | null = null;

function play(audio: Float32Array, rate: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    ctx ??= new AudioContext();
    void ctx.resume();
    const buf = ctx.createBuffer(1, audio.length, rate);
    buf.copyToChannel(new Float32Array(audio), 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => resolve();
    signal.addEventListener("abort", () => {
      try {
        src.stop();
      } catch {}
      resolve();
    });
    src.start();
  });
}

/**
 * Speaks a markdown reply sentence by sentence (the next sentence is synthesized while
 * the current one plays). Resolves when done or when `signal` aborts.
 */
export async function speak(markdown: string, signal: AbortSignal, natural = true): Promise<void> {
  const parts = sentences(speakableText(markdown));
  if (!parts.length) return;
  if (!natural || kokoroFailed) {
    for (const s of parts) if (!signal.aborted) await systemSpeak(s, signal);
    return;
  }
  let next = kokoro(parts[0]);
  for (let i = 0; i < parts.length && !signal.aborted; i++) {
    let clip: { audio: Float32Array; rate: number };
    try {
      clip = await next;
    } catch {
      kokoroFailed = true;
      for (const s of parts.slice(i)) if (!signal.aborted) await systemSpeak(s, signal);
      return;
    }
    if (i + 1 < parts.length) next = kokoro(parts[i + 1]);
    await play(clip.audio, clip.rate, signal);
  }
}
