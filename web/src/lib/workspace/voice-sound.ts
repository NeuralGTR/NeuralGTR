/**
 * The microphone and the loudspeaker of voice mode in the native app (docs/product/desktop-core.md#voice-mode). They are the
 * window's: it is told here when to listen and what to play (`chat:voice`), and gives what it hears and how far it is
 * (voice-commands.ts). The window takes what it plays out of what it hears; what is left of it at first, before it knows the room, is
 * told from the user by its loudness, as in the page (`createEchoGate`).
 */

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { localVoice, readsAloud, speechOf } from "@/lib/voice/local-voice";
import { keepSound } from "@/lib/voice/kept-sound";
import type { Mic } from "@/lib/voice/mic";
import type { VoiceSound } from "@/lib/voice/sound";
import { installedEngine } from "@/lib/voice/transcribe";
import { looksEnglish, rms } from "@/lib/voice/voice";

import { openSocketCall } from "./realtime-socket";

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

/** 16 bits a moment, the lower byte first, as numbers from -1 to 1. */
export function pcm16(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float32Array.from({ length: bytes.byteLength >> 1 }, (_, i) => view.getInt16(i * 2, true) / 32768);
}

/** The engine that needs no browser; the error says what is missing. */
export async function nativeEngine(): Promise<"local" | "server"> {
  const found = await installedEngine();
  if (!found) throw new Error(translator("composer")("errors.noTranscriber"));
  return found;
}

/** What a reply is in, for a model that reads only English: "en" or any other. Its first words tell when nothing else does. */
export const replyLanguage = (text: string): string => (looksEnglish(text) ? "en" : "other");

/**
 * Text as a WAV file; a model that fails, or doesn't read the reply's language, leaves it to the computer's own voice (lib/voice/tts.ts).
 * `reply`: `replyLanguage`, when the language itself isn't known.
 */
export async function soundOf(text: string, { language, reply, natural = true }: { language?: string; reply?: string; natural?: boolean } = {}): Promise<Uint8Array> {
  const system = () => desktopCall<Uint8Array>("voice:system", { text, language });
  return natural && readsAloud(await localVoice(), language ?? reply) ? speechOf(text).catch(system) : system();
}

const tell = (what: VoiceTell) => desktopCall<void>("voice:tell", what);

interface Opening {
  resolve: () => void;
  reject: (e: Error) => void;
}
let opening: Opening | null = null;
let feed: ((samples: Float32Array) => void) | null = null;

/** A piece the window plays, or will: how loud each 32 ms of it are, and since when it is heard. */
interface Piece {
  loud: Float32Array;
  since: number;
  over: (error?: string) => void;
}
let last = 0;
/** In the order they are heard in. */
const playing = new Map<number, Piece>();
/** What is heard comes back from the room a little later. */
const ROOM_MS = 200;

/** Loudness of a WAV file with 16 bits, as every voice here gives it. */
function loudness(wav: Uint8Array): Float32Array {
  const v = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let [rate, channels, bits] = [22_050, 1, 16];
  for (let at = 12; at + 8 <= wav.byteLength; ) {
    const [id, size] = [v.getUint32(at), v.getUint32(at + 4, true)];
    if (id === 0x666d7420 && at + 24 <= wav.byteLength) [channels, rate, bits] = [v.getUint16(at + 10, true), v.getUint32(at + 12, true), v.getUint16(at + 22, true)];
    if (id === 0x64617461 && bits === 16) {
      const samples = pcm16(wav.subarray(at + 8, Math.min(wav.byteLength, at + 8 + size)));
      const step = Math.max(1, Math.round((rate * channels * FRAME) / RATE));
      return Float32Array.from({ length: Math.ceil(samples.length / step) }, (_, n) => rms(samples.subarray(n * step, (n + 1) * step)));
    }
    at += 8 + size + (size % 2);
  }
  // Another kind of file: taken as loud all along, so the reply doesn't take itself for the user.
  return Float32Array.of(0.3);
}

/** How loud what plays is just now. */
export function outputLevel(): number {
  const piece = playing.values().next().value;
  if (!piece) return 0;
  const ms = (FRAME / RATE) * 1000;
  const at = performance.now() - piece.since;
  const [from, to] = [(at - ROOM_MS) / ms, at / ms].map((n) => Math.min(piece.loud.length - 1, Math.max(0, Math.floor(n))));
  return Math.max(...piece.loud.subarray(from, to + 1));
}

/** Plays a WAV file after what still plays. `over` is told when it was heard, or why it can't be. */
export function playPiece(wav: Uint8Array, over: (error?: string) => void): number {
  const n = ++last;
  playing.set(n, { loud: loudness(wav), since: performance.now(), over });
  void tell({ do: "play", n, wav }).catch((e: unknown) => played(n, e instanceof Error ? e.message : String(e)));
  return n;
}

/** Stops these, whose `over` isn't told. */
export function quiet(pieces: Iterable<number>): void {
  let some = false;
  for (const n of pieces) some = playing.delete(n) || some;
  if (some) void tell({ do: "quiet" }).catch(() => undefined);
}

/** The window's microphone, once it is on: what it hears goes to `to` until it is closed. */
export async function listen(to: (samples: Float32Array) => void): Promise<() => void> {
  await new Promise<void>((resolve, reject) => {
    opening?.reject(new Error("Another one was opened."));
    opening = { resolve, reject };
    void tell({ do: "listen" }).catch(reject);
  });
  feed = to;
  return () => {
    if (feed !== to) return;
    feed = null;
    void tell({ do: "close" }).catch(() => undefined);
  };
}

async function openMic(): Promise<Mic> {
  const kept = keepSound(RATE);
  let rest = new Float32Array(0);
  const listeners = new Set<Parameters<Mic["onFrame"]>[0]>();
  const close = await listen((samples) => {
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
  });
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
      close();
    },
  };
}

const createSpeaker: VoiceSound["createSpeaker"] = ({ natural, lang, signal, onStart }) => {
  // One voice for the whole reply.
  let reply: string | undefined;
  let made: Promise<void> = Promise.resolve();
  let trouble: Error | null = null;
  let started = false;
  const over: Promise<void>[] = [];
  const mine: number[] = [];
  const stopped = new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => {
      quiet(mine);
      resolve();
    }),
  );
  const play = async (text: string) => {
    if (signal.aborted || trouble) return;
    reply ??= replyLanguage(text);
    const wav = await soundOf(text, { language: lang, reply, natural });
    if (signal.aborted) return;
    over.push(
      new Promise((resolve) => {
        const done = (error?: string) => {
          if (error) trouble ??= new Error(error);
          resolve();
        };
        mine.push(playPiece(wav, done));
      }),
    );
    if (!started) onStart?.();
    started = true;
  };
  return {
    // How loud it is is known here, and the window takes it out of what it hears: the user may talk over it.
    engine: "natural",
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
  openMic: async () => {
    await nativeEngine();
    return openMic();
  },
  createSpeaker,
  outputLevel,
  warmUp: () => undefined,
  openCall: openSocketCall,
};

/** The window's microphone is on, or doesn't come on. */
export function micTold(error: { refused: boolean; why: string } | null): void {
  const o = opening;
  opening = null;
  if (!error) return o?.resolve();
  o?.reject(new Error(error.refused ? translator("composer")("errors.micRefused") : error.why));
}

/** What the window hears: 16 bits, 16000 times a second. */
export function heard(pcm: Uint8Array): void {
  feed?.(pcm16(pcm));
}

/** A piece is over, or couldn't be played. */
export function played(n: number, error?: string): void {
  const piece = playing.get(n);
  playing.delete(n);
  // The next one is heard from now on.
  const next = playing.values().next().value;
  if (piece && next) next.since = performance.now();
  piece?.over(error);
}
