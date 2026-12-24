import { desktopBridge } from "@/lib/desktop/desktop-bridge";
import { localVoice, transcribeLocally } from "@/lib/voice/local-voice";
import { speechText } from "@/lib/voice/voice";
import { encodeWav, resample16k } from "@/lib/voice/wav";
import { transcribeOnDevice, warmUpWhisper, webWhisperSupported } from "@/lib/voice/whisper-web";

/**
 * Speech to text (docs/product/web.md#voice-input), by one of four engines, best first:
 * - `local`: the transcription model the user picked in NeuralGTR Desktop (lib/voice/local-voice.ts).
 * - `server`: the local Whisper server, through /api/transcribe. The recording goes as a form with the language
 *   ("auto" detects it) and a prompt: the end of the chat, so names and terms in it are heard right. Nothing goes
 *   in the URL.
 * - `device`: Whisper in this browser (lib/voice/whisper-web.ts), where the browser's recognizer can't work: in
 *   NeuralGTR Desktop, in a browser without one, or once it failed with "network" (its speech service unreachable).
 * - `browser`: the browser's own recognizer (hooks/use-dictation.ts), live but sent to its vendor's service.
 */

export type SpeechEngine = "local" | "server" | "device" | "browser";

const hasRecognizer = () => typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);
let recognizerBroken = false;

/** The browser's recognizer can't reach its speech service ("network"): use Whisper in the browser from now on. */
export function recognizerFailed(): void {
  recognizerBroken = true;
}

/** Errors of the browser's recognizer that mean it will never work here (not "no speech heard"). */
export const isRecognizerOutage = (error: string) => error === "network" || error === "service-not-allowed" || error === "language-not-supported";

const canRecord = () => typeof MediaRecorder !== "undefined" || typeof AudioWorkletNode !== "undefined";

/** The engine that needs no browser, which is all the native app has (lib/workspace/voice-commands.ts); null without one. */
export async function installedEngine(): Promise<"local" | "server" | null> {
  if ((await localVoice()).listenWith) return "local";
  return (await whisperAvailable()) ? "server" : null;
}

/** Which engine to transcribe with (see above). */
export async function speechEngine(): Promise<SpeechEngine> {
  const installed = await installedEngine();
  if (installed === "local" || (installed && canRecord())) return installed;
  if (webWhisperSupported() && (!!desktopBridge() || !hasRecognizer() || recognizerBroken)) {
    warmUpWhisper();
    return "device";
  }
  return "browser";
}

/** 16 kHz-or-other mono samples to text with a recording engine (any but `browser`). */
export async function transcribeSamples(
  samples: Float32Array,
  rate: number,
  { engine, language = "auto", prompt = "", signal }: { engine: Exclude<SpeechEngine, "browser">; language?: string; prompt?: string; signal?: AbortSignal },
): Promise<Transcript> {
  const audio = await resample16k(samples, rate);
  if (engine !== "device") return transcribeWav(encodeWav(audio, 16000), { engine, language, prompt, signal });
  // Like the server route: what Whisper writes for noise ("(crickets chirping)", "[BLANK_AUDIO]") is dropped.
  const text = speechText([{ text: await transcribeOnDevice(audio, language) }]);
  signal?.throwIfAborted();
  return { text };
}

/** A 16 kHz mono WAV recording to text, with an engine that needs no browser. */
export async function transcribeWav(
  wav: Blob,
  { engine, language = "auto", prompt = "", signal }: { engine: "local" | "server"; language?: string; prompt?: string; signal?: AbortSignal },
): Promise<Transcript> {
  if (engine === "server") return transcribe(wav, { language, prompt, signal });
  const text = speechText([{ text: await transcribeLocally(wav, language, prompt) }]);
  signal?.throwIfAborted();
  return { text };
}

export interface Transcript {
  text: string;
  /** The language Whisper heard (ISO 639-1), when it reports one. */
  language?: string;
}

/** Whether the local Whisper server is running. */
export async function whisperAvailable(): Promise<boolean> {
  try {
    const res = await fetch("/api/transcribe", { cache: "no-store" });
    return !!((await res.json()) as { available?: boolean }).available;
  } catch {
    return false;
  }
}

export async function transcribe(wav: Blob, { language = "auto", prompt = "", signal }: { language?: string; prompt?: string; signal?: AbortSignal } = {}): Promise<Transcript> {
  const form = new FormData();
  form.append("file", wav, "speech.wav");
  form.append("language", language || "auto");
  if (prompt) form.append("prompt", prompt);
  const res = await fetch("/api/transcribe", { method: "POST", body: form, signal });
  const json = (await res.json()) as { text?: string; language?: string; error?: string };
  if (!res.ok) throw new Error(json.error ?? "Transcription failed.");
  return { text: (json.text ?? "").trim(), language: json.language };
}
