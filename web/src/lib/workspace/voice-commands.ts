/**
 * Dictation in the native app (commands.ts; docs/product/desktop-core.md#dictation): the window records, and what was said
 * becomes words here, with the user's own transcription model or their Whisper server. The recording is in memory only.
 */

import { translator } from "@/lib/i18n/core";
import { installedEngine, transcribeWav } from "@/lib/voice/transcribe";

import type { Command } from "./commands";
import { text } from "./fields";

/** Ten minutes of speech as a 16 kHz WAV file with 16 bits, in Base64, and a little more: what one message to the host can hold. */
const MAX_AUDIO = 27_000_000;

async function engine() {
  const found = await installedEngine();
  if (!found) throw new Error(translator("composer")("errors.noTranscriber"));
  return found;
}

export const voiceCommands: Record<string, Command> = {
  /** Asked before the microphone is turned on: an error says what is missing. */
  "voice.ready": async () => void (await engine()),
  /** A WAV recording as text; empty when nothing was said. */
  "voice.transcribe": async (a) => {
    const audio = Buffer.from(text(a.audio, "audio", MAX_AUDIO), "base64");
    return (await transcribeWav(new Blob([audio], { type: "audio/wav" }), { engine: await engine() })).text;
  },
};
