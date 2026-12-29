/**
 * Voice in the native app (commands.ts; docs/product/desktop-core.md#dictation): the window records and plays. What was said
 * becomes words here, with the user's own transcription model or their Whisper server, and words become sound with the
 * model picked to speak or the computer's own voice. Recordings and sound are in memory only, and stay on the computer.
 */

import type { ChatVoice } from "@/hooks/use-chat-voice";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { SPECIALISTS } from "@/lib/models/local-jobs";
import { transcribeWav } from "@/lib/voice/transcribe";
import { sentences, speakableText } from "@/lib/voice/voice";

import type { Command } from "./commands";
import { MAX_AUDIO, bool, oneOf, optional, text, whole } from "./fields";
import type { VoiceView } from "./protocol";
import { heard, micTold, nativeEngine, played, replyLanguage, soundOf } from "./voice-sound";

const MAX_REPLY = 1_000_000;
const MAX_PIECE = 5000;

/** Voice mode as the window shows it; null while it is off. */
export function voiceView(v: ChatVoice): VoiceView | null {
  if (v.status === "off" && !v.error) return null;
  const words = translator("composer");
  return { status: v.status, title: v.line.title, note: v.line.note, heard: v.heard, failed: !!v.error, talkOver: v.talkOver, place: v.realtime ? words("voice.goesToOpenai") : words("voice.staysHere") };
}

/** What comes many times a second and changes nothing by itself: nothing is rendered for it (headless.ts). */
export const SOUND_COMMANDS: ReadonlySet<unknown> = new Set(["voice.sound", "voice.played"]);
/** A second of 16 bits at 16000, in Base64, and a little more. */
const MAX_SOUND = 48_000;

/** What the reply read aloud last is in, which one of its pieces may not tell (`replyLanguage`). */
let aloud: string | undefined;

export const voiceCommands = {
  /** Downloads one of the recommended models that transcribe or speak, and uses it for that. How it goes comes as `localDownload`. */
  "voice.get": async (a) => {
    const job = oneOf(a.job, ["listen", "speak"] as const, "job");
    const model = SPECIALISTS.find((s) => s.repo === a.repo && s.job === job);
    if (!model) throw new Error("Invalid repo.");
    const { id } = await desktopCall<{ id: string | null }>("local-models:download", { repo: model.repo, engine: "llama" });
    // Cancelled, or it failed on the way, which the download says.
    if (id) await desktopCall("local-models:settings", job === "listen" ? { listenWith: id } : { speakWith: id });
  },
  /** Asked before the microphone is turned on: an error says what is missing. */
  "voice.ready": async () => void (await nativeEngine()),
  /** A WAV recording as text; empty when nothing was said. */
  "voice.transcribe": async (a) => {
    const audio = Buffer.from(text(a.audio, "audio", MAX_AUDIO), "base64");
    return (await transcribeWav(new Blob([audio], { type: "audio/wav" }), { engine: await nativeEngine() })).text;
  },
  /** A reply in the pieces it is read aloud in (hooks/use-speech.ts). */
  "voice.sentences": async (a) => {
    const words = speakableText(text(a.text, "text", MAX_REPLY));
    aloud = replyLanguage(words);
    return sentences(words, 120);
  },
  /** One of them as a WAV file. */
  "voice.speak": async (a) => soundOf(text(a.text, "text", MAX_PIECE), { language: optional(a.language, (v) => text(v, "language", 20)), reply: aloud }),

  /** Voice mode in the open chat. The window hears from `chat:voice` when to listen and what to play (voice-sound.ts). */
  "voice.start": (_a, r) => void r.voice().start(),
  /** Ends it, with the reply being written. */
  "voice.end": (_a, r) => r.voice().end(),
  /** A tap: stops the reply, and listens again. */
  "voice.interrupt": (_a, r) => r.voice().interrupt(),
  /** The microphone is on, or why it isn't. */
  "voice.mic": (a) => micTold(a.error === undefined ? null : { refused: bool(a.refused, "refused"), why: text(a.error, "error", 2000) }),
  "voice.sound": (a) => heard(Buffer.from(text(a.audio, "audio", MAX_SOUND), "base64")),
  "voice.played": (a) => played(whole(a.n, "n"), optional(a.error, (v) => text(v, "error", 2000))),
} satisfies Record<string, Command>;
