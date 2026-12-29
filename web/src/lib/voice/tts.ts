/**
 * Text to speech for voice mode (docs/product/web.md#voice-mode). The natural voice is Kokoro-82M
 * (Apache-2.0), run in this browser with ONNX Runtime Web inside a Web Worker: the library comes
 * from the jsDelivr CDN and the model (326 MB for WebGPU, 92 MB for WebAssembly) from Hugging
 * Face, so nothing the user says or hears is sent to a speech service.
 *
 * - The model is kept in the origin's private file system (OPFS): the browser's Cache API
 *   refuses an entry that big ("Unexpected internal error"), so without this the WebGPU model
 *   was downloaded again on every page load (15-20 s on a fast line).
 * - Speech never waits for Kokoro: until it is ready (and for replies that aren't English, which
 *   Kokoro's voices can't say), the browser's own speech synthesis speaks.
 * - In NeuralGTR Desktop a speech model the user picked speaks instead (lib/voice/local-voice.ts), in its own languages.
 * - A reply is spoken chunk by chunk while it is still being written (`createSpeaker`).
 */

import { cdnUrl } from "@/lib/cdn";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { localVoice, localVoiceNow, readsAloud, speakLocally } from "@/lib/voice/local-voice";
import { rms } from "@/lib/voice/voice";

export const KOKORO_URL = cdnUrl("npm/kokoro-js@1.2.1/dist/kokoro.web.js");
export const KOKORO_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_VOICE = "af_heart";

// WebGPU only works in fp32 (fp16 and q4f16 come out as noise: measured by transcribing them).
// WebAssembly (q8) is the fallback, used only when it keeps up with real time.
const WORKER = `
const OPFS_DIR = "kokoro-cache";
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
        if (handle.createWritable) {
          const w = await handle.createWritable();
          await w.write(data);
          await w.close();
        } else {
          const h = await handle.createSyncAccessHandle();
          h.truncate(0); h.write(data); h.flush(); h.close();
        }
      } catch {
        return cache.put(key, response).catch(() => {});
      }
    },
  };
};
let ready = null;
async function load() {
  const m = await import("${KOKORO_URL}");
  let shown = -1;
  const progress = (p) => {
    if (p.status !== "progress" || !/\\.onnx$/.test(p.file || "") || !p.total) return;
    const pct = Math.floor((p.loaded / p.total) * 100);
    if (pct !== shown) self.postMessage({ type: "progress", loaded: p.loaded, total: p.total });
    shown = pct;
  };
  const open = (device, dtype) => m.KokoroTTS.from_pretrained("${KOKORO_MODEL}", { device, dtype, progress_callback: progress });
  let tts = null, device = "wasm";
  if (self.navigator.gpu) {
    try { tts = await open("webgpu", "fp32"); device = "webgpu"; } catch {}
  }
  tts ??= await open("wasm", "q8");
  // The first sentence compiles the kernels (about 2.5 s on WebGPU); the second tells whether this device keeps up.
  await tts.generate("Hi.", { voice: "${KOKORO_VOICE}" });
  const t = performance.now();
  const out = await tts.generate("Hello, this is a short test sentence.", { voice: "${KOKORO_VOICE}" });
  const realtime = (performance.now() - t) / 1000 / (out.audio.length / out.sampling_rate);
  self.postMessage({ type: "ready", device, realtime });
  return tts;
}
self.onmessage = async (e) => {
  const { id, text, voice } = e.data;
  try {
    ready ??= load();
    const tts = await ready;
    if (!text) return self.postMessage({ id, audio: new Float32Array(0), rate: 24000 });
    const out = await tts.generate(text, { voice });
    self.postMessage({ id, audio: out.audio, rate: out.sampling_rate }, [out.audio.buffer]);
  } catch (err) {
    ready = null;
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
};`;

export interface VoiceLoad {
  state: "idle" | "loading" | "ready" | "failed";
  /** 0-1 while the model downloads (the first time only). */
  progress?: number;
}

let load: VoiceLoad = { state: "idle" };
const loadListeners = new Set<(l: VoiceLoad) => void>();
function setLoad(l: VoiceLoad) {
  load = l;
  for (const cb of loadListeners) cb(l);
}
/** Kokoro's loading state; `onVoiceLoad` is called whenever it changes. */
export const voiceLoad = () => load;
export function onVoiceLoad(cb: (l: VoiceLoad) => void): () => void {
  loadListeners.add(cb);
  return () => loadListeners.delete(cb);
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (a: { audio: Float32Array; rate: number }) => void; reject: (e: Error) => void }>();

function kokoro(text: string): Promise<{ audio: Float32Array; rate: number }> {
  if (!worker) {
    const url = URL.createObjectURL(new Blob([WORKER], { type: "text/javascript" }));
    worker = new Worker(url, { type: "module" });
    worker.onmessage = (
      e: MessageEvent<{ id?: number; type?: string; audio?: Float32Array; rate?: number; error?: string; loaded?: number; total?: number; realtime?: number }>,
    ) => {
      const d = e.data;
      if (d.type === "progress") {
        if (d.total) setLoad({ state: "loading", progress: Math.min(1, (d.loaded ?? 0) / d.total) });
        return;
      }
      // Slower than real time would stutter mid-sentence: the system voice is better then.
      if (d.type === "ready") return setLoad({ state: (d.realtime ?? 0) < 0.8 ? "ready" : "failed" });
      const p = pending.get(d.id ?? -1);
      pending.delete(d.id ?? -1);
      if (!p) return;
      if (d.audio && d.rate) p.resolve({ audio: d.audio, rate: d.rate });
      else {
        setLoad({ state: "failed" });
        p.reject(new Error(d.error ?? "Speech failed."));
      }
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, text, voice: KOKORO_VOICE });
  });
}

/** Loads the natural voice in the background (voice mode opening): the picked local model, else Kokoro here. Speech doesn't wait for it. */
export function warmUpVoice(): void {
  void localVoice().then(({ speakWith }) => {
    if (speakWith) return void desktopCall("local-models:start", { id: speakWith }).catch(() => undefined);
    if (load.state !== "idle") return;
    setLoad({ state: "loading" });
    kokoro("").catch(() => setLoad({ state: "failed" }));
  });
}

let ctx: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
const block = new Float32Array(512);

function output(): { ctx: AudioContext; analyser: AnalyserNode } {
  if (!ctx || !analyser) {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.connect(ctx.destination);
  }
  void ctx.resume();
  return { ctx, analyser };
}

/** Loudness (RMS) of what the natural voice is playing right now (0 for the system voice, which can't be measured). */
export function outputLevel(): number {
  if (!analyser) return 0;
  analyser.getFloatTimeDomainData(block);
  return rms(block);
}

function play(audio: Float32Array, rate: number, signal: AbortSignal, onStart: () => void): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted || !audio.length) return resolve();
    const { ctx, analyser } = output();
    const buf = ctx.createBuffer(1, audio.length, rate);
    buf.copyToChannel(new Float32Array(audio), 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(analyser);
    src.onended = () => resolve();
    signal.addEventListener("abort", () => {
      try {
        src.stop();
      } catch {}
      resolve();
    });
    src.start();
    onStart();
  });
}

function systemSpeak(text: string, lang: string | undefined, signal: AbortSignal, onStart: () => void): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || signal.aborted) return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang || navigator.language || "en-US";
    const voice = lang ? window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.toLowerCase())) : undefined;
    if (voice) u.voice = voice;
    u.onstart = onStart;
    u.onend = u.onerror = () => resolve();
    signal.addEventListener("abort", () => {
      window.speechSynthesis.cancel();
      resolve();
    });
    window.speechSynthesis.speak(u);
  });
}

export interface Speaker {
  /** Queues a chunk of plain text (already speakable). */
  say(text: string): void;
  /** No more chunks: resolves when everything is spoken, or at once when aborted. */
  end(): Promise<void>;
  /** "natural" (a local model or Kokoro, measurable for barge-in) or "system". */
  engine: "natural" | "system";
}

/**
 * Speaks chunks in order as they come; with the natural voice the next chunk is synthesized while the
 * current one plays. The engine is chosen once per reply, so one reply never switches voices.
 * `onStart` fires when the first sound plays.
 */
export function createSpeaker({ natural, lang, signal, onStart }: { natural: boolean; lang?: string; signal: AbortSignal; onStart?: () => void }): Speaker {
  const english = !lang || lang.toLowerCase().startsWith("en");
  const local = readsAloud(localVoiceNow(), lang);
  const engine = natural && (local || (english && load.state === "ready")) ? "natural" : "system";
  const clipOf = local ? speakLocally : kokoro;
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    onStart?.();
  };
  let chain: Promise<void> = Promise.resolve();
  let failed = false;
  return {
    engine,
    say(text: string) {
      if (signal.aborted || !text.trim()) return;
      if (engine === "natural" && !failed) {
        const clip = clipOf(text);
        clip.catch(() => {}); // handled below, in order
        chain = chain.then(async () => {
          if (signal.aborted) return;
          try {
            const c = await clip;
            await play(c.audio, c.rate, signal, start);
          } catch {
            failed = true;
            await systemSpeak(text, lang, signal, start);
          }
        });
      } else {
        chain = chain.then(() => systemSpeak(text, lang, signal, start));
      }
    },
    end() {
      return new Promise((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener("abort", () => resolve());
        void chain.then(() => resolve());
      });
    },
  };
}
