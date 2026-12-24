/**
 * The microphone and the loudspeaker of voice mode in the native app (docs/product/desktop-core.md#voice-mode). They are the
 * window's: it is told here when to listen and what to play (`chat:voice`), and gives what it hears and how far it is
 * (voice-commands.ts). Its microphone doesn't remove echo, so what comes while a reply plays is left out.
 */

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { localVoice, speechOf } from "@/lib/voice/local-voice";
import { keepSound } from "@/lib/voice/kept-sound";
import type { Mic } from "@/lib/voice/mic";
import type { VoiceSound } from "@/lib/voice/sound";
import { installedEngine } from "@/lib/voice/transcribe";
import { rms } from "@/lib/voice/voice";

/** What the window is told. */
export type VoiceTell =
  /** Turn the microphone on, or off. */
  | { do: "listen" | "close" }
  /** Play this WAV file after what still plays; `voice.played` comes with its number when it is over. */
  | { do: "play"; n: number; wav: Uint8Array }
  /** Stop playing. */
  | { do: "quiet" };

const RATE = 16_000;
/** 32 ms, as the page's microphone has it (lib/voice/mic.ts). */
const FRAME = 512;
/** The room still sounds a little after the loudspeaker. */
const ECHO_MS = 250;

/** The engine that needs no browser; the error says what is missing. */
export async function nativeEngine(): Promise<"local" | "server"> {
  const found = await installedEngine();
  if (!found) throw new Error(translator("composer")("errors.noTranscriber"));
  return found;
}

/** Text as a WAV file; a model that fails leaves it to the computer's own voice (lib/voice/tts.ts). */
export async function soundOf(text: string, language?: string): Promise<Uint8Array> {
  const system = () => desktopCall<Uint8Array>("voice:system", { text, language });
  return (await localVoice()).speakWith ? speechOf(text).catch(system) : system();
}

const tell = (what: VoiceTell) => desktopCall<void>("voice:tell", what);

interface Opening {
  resolve: (m: Mic) => void;
  reject: (e: Error) => void;
}
let opening: Opening | null = null;
let feed: ((samples: Float32Array) => void) | null = null;

let last = 0;
const playing = new Map<number, (error?: string) => void>();
let quietUntil = 0;

function openMic(): Promise<Mic> {
  return new Promise((resolve, reject) => {
    opening?.reject(new Error("Another one was opened."));
    opening = { resolve, reject };
    void tell({ do: "listen" }).catch(reject);
  });
}

function microphone(): Mic {
  const kept = keepSound(RATE);
  let rest = new Float32Array(0);
  const listeners = new Set<Parameters<Mic["onFrame"]>[0]>();
  const mine = (samples: Float32Array) => {
    if (playing.size || performance.now() < quietUntil) return void (rest = new Float32Array(0));
    const all = new Float32Array(rest.length + samples.length);
    all.set(rest);
    all.set(samples, rest.length);
    const whole = all.length - (all.length % FRAME);
    rest = all.slice(whole);
    const now = performance.now();
    for (let at = 0; at < whole; at += FRAME) {
      const frame = all.subarray(at, at + FRAME);
      kept.push(frame);
      const t = now - ((whole - at - FRAME) / RATE) * 1000;
      const level = rms(frame);
      for (const cb of [...listeners]) cb(level, t);
    }
  };
  feed = mine;
  return {
    rate: RATE,
    get position() {
      return kept.position;
    },
    onFrame(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    slice: kept.slice,
    close() {
      listeners.clear();
      if (feed !== mine) return;
      feed = null;
      void tell({ do: "close" }).catch(() => undefined);
    },
  };
}

const createSpeaker: VoiceSound["createSpeaker"] = ({ lang, signal, onStart }) => {
  let made: Promise<void> = Promise.resolve();
  let trouble: Error | null = null;
  let started = false;
  const over: Promise<void>[] = [];
  const mine = new Set<number>();
  const stopped = new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => {
      for (const n of mine) playing.delete(n);
      quietUntil = performance.now() + ECHO_MS;
      if (mine.size) void tell({ do: "quiet" }).catch(() => undefined);
      resolve();
    }),
  );
  const play = async (text: string) => {
    if (signal.aborted || trouble) return;
    const wav = await soundOf(text, lang);
    if (signal.aborted) return;
    const n = ++last;
    mine.add(n);
    over.push(
      new Promise((resolve) =>
        playing.set(n, (error) => {
          if (error) trouble ??= new Error(error);
          playing.delete(n);
          mine.delete(n);
          quietUntil = performance.now() + ECHO_MS;
          resolve();
        }),
      ),
    );
    if (!started) onStart?.();
    started = true;
    await tell({ do: "play", n, wav });
  };
  return {
    // The user stops it with a tap: without echo removal the microphone can't tell them from the reply.
    engine: "system",
    say(text) {
      if (signal.aborted || !text.trim()) return;
      made = made.then(() => play(text)).catch((e: unknown) => void (trouble ??= e instanceof Error ? e : new Error(String(e))));
    },
    async end() {
      await Promise.race([stopped, made.then(() => Promise.all(over))]);
      if (trouble && !signal.aborted) throw trouble;
    },
  };
};

export const NATIVE_SOUND: VoiceSound = {
  engine: nativeEngine,
  // The microphone only once something can write what it hears.
  openMic: async () => (await nativeEngine(), openMic()),
  createSpeaker,
  outputLevel: () => 0,
  warmUp: () => undefined,
};

/** The window's microphone is on, or doesn't come on. */
export function micTold(error: { refused: boolean; why: string } | null): void {
  const o = opening;
  opening = null;
  if (!error) return o?.resolve(microphone());
  o?.reject(new Error(error.refused ? translator("composer")("errors.micRefused") : error.why));
}

/** What the window hears: 16 bits, 16000 times a second. */
export function heard(pcm: Uint8Array): void {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const samples = new Float32Array(pcm.byteLength >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  feed?.(samples);
}

/** A piece is over, or couldn't be played. */
export const played = (n: number, error?: string): void => playing.get(n)?.(error);
