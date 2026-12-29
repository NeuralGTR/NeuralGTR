/**
 * Voice through the user's own local models in NeuralGTR Desktop (docs/product/local-models.md#speech-transcription-and-decisions):
 * the model picked to speak or to listen in Settings → Models → On this computer, asked through the main process.
 * Nothing leaves the computer. Without a pick, the app's small built-in engines do it (lib/voice/tts.ts, transcribe.ts).
 */

import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { SPECIALISTS } from "@/lib/models/local-jobs";
import type { LocalStatus } from "@/lib/models/local-models";

interface Picked {
  speakWith: string | null;
  speakVoice: string | null;
  listenWith: string | null;
  /** The only language `speakWith` reads, when it can't read others. */
  reads: string | null;
}
const NONE: Picked = { speakWith: null, speakVoice: null, listenWith: null, reads: null };

let picked: Picked = NONE;
let read: Promise<Picked> | null = null;

/** What the user picked, read once and again whenever the local models change. */
export function localVoice(): Promise<Picked> {
  if (!desktopBridge()) return Promise.resolve(NONE);
  if (!read) {
    const load = () =>
      desktopCall<LocalStatus>("local-models:status").then(
        ({ settings: { speakWith, speakVoice, listenWith }, models }) => {
          const repo = models.find((m) => m.id === speakWith)?.repo;
          const reads = SPECIALISTS.find((s) => s.repo === repo)?.reads ?? null;
          return (picked = { speakWith, speakVoice, listenWith, reads });
        },
        () => picked,
      );
    read = load();
    onDesktopEvent("local-models:changed", () => void (read = load()));
  }
  return read;
}

/** The same without waiting: nothing until `localVoice` answered once. */
export const localVoiceNow = (): Picked => picked;

/** Whether the picked model reads this language aloud; one that isn't known counts as its own. */
export const readsAloud = ({ speakWith, reads }: Picked, lang: string | undefined): boolean => !!speakWith && (!reads || !lang || lang.toLowerCase().split("-")[0] === reads);

/** Text as a WAV file, in the picked model's voice. */
export async function speechOf(text: string): Promise<Uint8Array> {
  const { speakWith, speakVoice } = await localVoice();
  return desktopCall<Uint8Array>("local-models:speak", { id: speakWith, text, voice: speakVoice });
}

/** The same, ready to play. */
export const speakLocally = async (text: string) => decodeWav(await speechOf(text));

/** A 16 kHz recording as text. */
export async function transcribeLocally(wav: Blob, language: string, prompt: string): Promise<string> {
  const { listenWith } = await localVoice();
  return desktopCall<string>("local-models:transcribe", { id: listenWith, audio: new Uint8Array(await wav.arrayBuffer()), language, prompt });
}

/** The first channel of a 16-bit or float WAV file, as speech models write them. */
export function decodeWav(bytes: Uint8Array): { audio: Float32Array; rate: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file.");
  let format = { float: false, channels: 1, rate: 24_000, bits: 16 };
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === "fmt ") format = { float: v.getUint16(body, true) === 3, channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    if (tag(at) === "data") {
      const step = (format.bits / 8) * format.channels;
      // A streamed file says its size is unknown: read to the end.
      const audio = new Float32Array(Math.floor(Math.min(size, bytes.length - body) / step));
      for (let i = 0; i < audio.length; i++) audio[i] = format.float ? v.getFloat32(body + i * step, true) : v.getInt16(body + i * step, true) / 0x8000;
      return { audio, rate: format.rate };
    }
    at = body + size + (size % 2);
  }
  throw new Error("The WAV file has no sound.");
}
