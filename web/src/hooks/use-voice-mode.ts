"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { recognizerClass } from "@/hooks/use-dictation";
import { track } from "@/lib/analytics/client";
import type { Mic } from "@/lib/voice/mic";
import { PAGE_SOUND, type VoiceSound } from "@/lib/voice/sound";
import { isRecognizerOutage, recognizerFailed, transcribeSamples, type SpeechEngine, type Transcript } from "@/lib/voice/transcribe";
import type { Speaker } from "@/lib/voice/tts";
import { createEchoGate, createEndpointer, createSentenceStream, isNonSpeech, looksUnfinished, whisperPrompt } from "@/lib/voice/voice";

export type VoiceStatus = "off" | "starting" | "listening" | "hearing" | "transcribing" | "thinking" | "speaking";

/** Audio kept from before speech was detected, so the first syllable isn't cut (detection takes 150 ms of sound). */
const PREROLL_S = 0.5;
/** When a transcript sounds cut off ("… and"), how much longer to wait for more. */
const HOLD_MS = 1200;
/** Barge-in needs this much talking over the reply, a little louder than normal speech detection. */
const BARGE = { minSpeechMs: 250, minLevel: 0.03, factor: 4 };

export interface VoiceModeOptions {
  /** Sends a message; resolves with the whole reply. */
  send: (text: string) => Promise<string | undefined>;
  /** The reply being written right now (its message id and text so far), or null. Speech starts from it. */
  live: { id: string; content: string } | null;
  /** Stops the reply being written (the user cut in). */
  stopReply: () => void;
  naturalVoice: boolean;
  /** "auto" or a language code (Settings -> Voice -> Speech language). */
  language: string;
  /** The chat's model, woken up when voice mode opens. */
  model: string;
  /** The chat so far, for Whisper's prompt. */
  history: () => { role: string; content: string }[];
  /** The page's own unless given; never changes. */
  sound?: VoiceSound;
}

let lastWake = 0;
function wake(model: string) {
  if (!model || Date.now() - lastWake < 30_000) return;
  lastWake = Date.now();
  void fetch("/api/models/wake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }) }).catch(() => {});
}

/** One turn with the browser's recognizer (when neither Whisper engine is used, lib/voice/transcribe.ts). */
function recognizeTurn(signal: AbortSignal, lang: string, onSpeech: () => void): Promise<Transcript | null> {
  const Ctor = recognizerClass();
  if (!Ctor) return Promise.reject(new Error("Voice input is not available in this browser."));
  return new Promise((resolve, reject) => {
    const r = new Ctor();
    r.lang = lang === "auto" ? navigator.language || "en-US" : lang;
    r.continuous = false;
    r.interimResults = true;
    let text = "";
    r.onresult = (e) => {
      onSpeech();
      text = Array.from({ length: e.results.length }, (_, i) => e.results[i][0].transcript).join("");
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      // The speech service is unreachable: the next session uses Whisper in the browser (lib/voice/transcribe.ts).
      if (isRecognizerOutage(e.error)) {
        recognizerFailed();
        return reject(new Error("This browser's speech service can't be reached. Voice mode now runs speech recognition on this device: start it again."));
      }
      reject(new Error(`Voice input error: ${e.error}`));
    };
    r.onend = () => resolve(signal.aborted ? null : { text: text.trim() });
    signal.addEventListener("abort", () => r.abort());
    r.start();
  });
}

/**
 * Hands-free conversation the way the big voice assistants do it (docs/product/web.md#voice-mode):
 * the mic stays open for the whole session; when the user pauses, transcription starts at once
 * (Whisper on the local server or in this browser, else the browser's recognizer) and the turn ends after a short silence, or a
 * little later when the words sound unfinished; the reply is spoken sentence by sentence while
 * it is still being written; talking over it stops it and starts the next turn.
 */
export function useVoiceMode(options: VoiceModeOptions) {
  const sound = options.sound ?? PAGE_SOUND;
  const tv = useTranslations("chat.voiceMode.status");
  const [status, setStatusState] = useState<VoiceStatus>("off");
  const [detail, setDetail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [heard, setHeard] = useState("");
  const [since, setSince] = useState(0);
  /** Whether talking over the reply stops it (the natural voice; the system voice can only be tapped). */
  const [talkOver, setTalkOver] = useState(false);
  const statusRef = useRef<VoiceStatus>("off");
  const setStatus = useCallback((s: VoiceStatus) => {
    statusRef.current = s;
    setStatusState(s);
    if (s === "thinking") setSince(Date.now());
  }, []);
  const session = useRef<AbortController | null>(null);
  const speaking = useRef<AbortController | null>(null);
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  }, [options]);

  // Loudness for the overlay's circle, outside React state (30 readings a second).
  const levelListeners = useRef(new Set<(l: number) => void>());
  const onLevel = useCallback((cb: (l: number) => void) => {
    levelListeners.current.add(cb);
    return () => void levelListeners.current.delete(cb);
  }, []);
  const emitLevel = (l: number) => levelListeners.current.forEach((cb) => cb(l));

  // The reply being spoken while it streams in.
  const liveTurn = useRef<{ prevId: string | null; consumed: string; speaker: Speaker; stream: ReturnType<typeof createSentenceStream> } | null>(null);
  useEffect(() => {
    const lt = liveTurn.current;
    const live = options.live;
    if (!lt || !live || live.id === lt.prevId || !live.content.startsWith(lt.consumed)) return;
    const delta = live.content.slice(lt.consumed.length);
    if (!delta) return;
    lt.consumed = live.content;
    for (const chunk of lt.stream.push(delta)) lt.speaker.say(chunk);
  }, [options.live]);

  const stop = useCallback(() => {
    session.current?.abort();
    session.current = null;
    speaking.current?.abort();
    setError(null);
    setDetail(null);
    setStatus("off");
    emitLevel(0);
  }, [setStatus]);

  /** Stops the reply (spoken and written) and listens again. */
  const interrupt = useCallback(() => {
    if (!speaking.current) return;
    speaking.current.abort();
    opts.current.stopReply();
  }, []);

  /** Records and transcribes one turn with Whisper (`engine`). `bargeAt`: the mic position where the user cut into the reply. */
  const whisperTurn = useCallback(
    (mic: Mic, engine: Exclude<SpeechEngine, "browser">, signal: AbortSignal, bargeAt: number | null): Promise<Transcript | null> =>
      new Promise((resolve, reject) => {
        const ep = createEndpointer();
        const preroll = Math.round(PREROLL_S * mic.rate);
        let turnStart = 0;
        const { language, history } = opts.current;
        const prompt = whisperPrompt(history());
        type Job = { ctrl: AbortController; promise: Promise<Transcript> };
        let job: Job | null = null;
        let held: Job | null = null;
        let closed = false;
        const run = (): Job => {
          const ctrl = new AbortController();
          const audio = mic.slice(turnStart, mic.position);
          const promise = transcribeSamples(audio, mic.rate, { engine, language, prompt, signal: ctrl.signal });
          promise.catch(() => {});
          return { ctrl, promise };
        };
        const finish = (value: Transcript | null, err?: unknown) => {
          if (closed) return;
          closed = true;
          unsubscribe();
          signal.removeEventListener("abort", onAbort);
          if (err) reject(err);
          else resolve(value);
        };
        const onAbort = () => {
          job?.ctrl.abort();
          finish(null);
        };
        const end = async () => {
          setStatus("transcribing");
          const mine = (job ??= run());
          // Talking again before the transcript is in continues the same turn.
          ep.reopen();
          let result: Transcript;
          try {
            result = await mine.promise;
          } catch (e) {
            if (job === mine && !signal.aborted) finish(null, e);
            return;
          }
          if (job !== mine || closed) return;
          if (isNonSpeech(result.text)) return finish({ text: "" });
          if (held !== mine && looksUnfinished(result.text)) {
            held = mine;
            setStatus("hearing");
            ep.closeAt(performance.now() + HOLD_MS);
            return;
          }
          finish(result);
        };
        const unsubscribe = mic.onFrame((level, t, prob) => {
          const ev = ep.push(level, t, prob);
          if (ev === "speech") {
            turnStart = Math.max(0, mic.position - preroll);
            setStatus("hearing");
            wake(opts.current.model);
          } else if (ev === "pause") {
            job = run();
          } else if (ev === "resume") {
            job?.ctrl.abort();
            job = null;
            setStatus("hearing");
          } else if (ev === "end") {
            void end();
          }
        });
        signal.addEventListener("abort", onAbort);
        if (bargeAt !== null) {
          ep.startSpeech(performance.now());
          turnStart = Math.max(0, bargeAt - preroll);
          setStatus("hearing");
        } else {
          setStatus("listening");
        }
      }),
    [setStatus],
  );

  /** Sends the turn and speaks the reply as it streams. Returns the mic position where the user cut in, or null. */
  const reply = useCallback(
    async (turn: Transcript, mic: Mic, signal: AbortSignal): Promise<number | null> => {
      const { naturalVoice, language } = opts.current;
      setStatus("thinking");
      const talk = new AbortController();
      speaking.current = talk;
      const stopTalk = () => talk.abort();
      signal.addEventListener("abort", stopTalk);
      let playing = false;
      const speaker = sound.createSpeaker({
        natural: naturalVoice,
        lang: turn.language ?? (language !== "auto" ? language : undefined),
        signal: talk.signal,
        onStart: () => {
          playing = true;
          setStatus("speaking");
        },
      });
      setTalkOver(speaker.engine === "natural");
      const stream = createSentenceStream();
      const lt = { prevId: opts.current.live?.id ?? null, consumed: "", speaker, stream };
      liveTurn.current = lt;
      // Barge-in, only over the natural voice: the system voice's loudness can't be measured, so
      // its echo can't be told apart from the user (tap the circle to stop it instead).
      let bargeAt: number | null = null;
      const gate = createEchoGate();
      const bep = createEndpointer(BARGE);
      const unsubscribe = mic.onFrame((level, t, prob) => {
        if (!playing || talk.signal.aborted || speaker.engine !== "natural") return;
        // Both must agree: louder than the echo of the reply, and a voice (not a cough or a clatter).
        const gated = gate.push(level, sound.outputLevel());
        if (bep.push(prob === undefined || prob >= 0.5 ? gated : 0, t) === "speech") {
          bargeAt = mic.position - Math.round(((BARGE.minSpeechMs + 100) / 1000) * mic.rate);
          talk.abort();
          opts.current.stopReply();
        }
      });
      try {
        const final = await opts.current.send(turn.text);
        liveTurn.current = null;
        if (!talk.signal.aborted && final) {
          const rest = final.startsWith(lt.consumed) ? final.slice(lt.consumed.length) : lt.consumed ? "" : final;
          for (const chunk of [...stream.push(rest), ...stream.flush()]) speaker.say(chunk);
        } else if (!talk.signal.aborted) {
          for (const chunk of stream.flush()) speaker.say(chunk);
        }
        await speaker.end();
      } finally {
        liveTurn.current = null;
        unsubscribe();
        signal.removeEventListener("abort", stopTalk);
        if (speaking.current === talk) speaking.current = null;
      }
      return bargeAt;
    },
    [setStatus, sound],
  );

  const start = useCallback(async () => {
    if (session.current) return;
    const s = new AbortController();
    session.current = s;
    setError(null);
    setHeard("");
    setStatus("starting");
    setDetail(tv("startingMic"));
    track("voice_started");
    const { naturalVoice, model } = opts.current;
    if (naturalVoice) sound.warmUp();
    wake(model);
    let mic: Mic | null = null;
    try {
      const engineUp = sound.engine();
      // Told below, once the microphone is there.
      engineUp.catch(() => {});
      mic = await sound.openMic();
      if (s.signal.aborted) return;
      setDetail(tv("startingRecognition"));
      const engine = await engineUp;
      setDetail(null);
      const m = mic;
      const unsubscribeLevel = m.onFrame((level) => emitLevel(statusRef.current === "speaking" ? Math.max(level, sound.outputLevel()) : level));
      s.signal.addEventListener("abort", unsubscribeLevel);
      let bargeAt: number | null = null;
      while (!s.signal.aborted) {
        const turn =
          engine !== "browser"
          ? await whisperTurn(m, engine, s.signal, bargeAt)
          : (setStatus("listening"), await recognizeTurn(s.signal, opts.current.language, () => setStatus("hearing")));
        bargeAt = null;
        if (!turn || s.signal.aborted) break;
        if (!turn.text || isNonSpeech(turn.text)) continue;
        setHeard(turn.text);
        bargeAt = await reply(turn, m, s.signal);
      }
    } catch (e) {
      setError(e instanceof Error ? (e.name === "NotAllowedError" ? tv("micBlocked") : e.message) : String(e));
    } finally {
      mic?.close();
      if (session.current === s) session.current = null;
      setDetail(null);
      setStatus("off");
      emitLevel(0);
    }
  }, [setStatus, whisperTurn, reply, tv, sound]);

  useEffect(() => () => session.current?.abort(), []);

  return { status, detail, error, heard, since, talkOver, onLevel, start, stop, interrupt };
}
