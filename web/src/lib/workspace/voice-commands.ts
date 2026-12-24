/**
 * Voice in the native app (commands.ts; docs/product/desktop-core.md#dictation): the window records and plays. What was said
 * becomes words here, with the user's own transcription model or their Whisper server, and words become sound with the
 * model picked to speak or the computer's own voice. Recordings and sound are in memory only, and stay on the computer.
 */

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { localVoice, speechOf } from "@/lib/voice/local-voice";
import { installedEngine, transcribeWav } from "@/lib/voice/transcribe";
import { sentences, speakableText } from "@/lib/voice/voice";

import type { Command } from "./commands";
import { text } from "./fields";

/** Ten minutes of speech as a 16 kHz WAV file with 16 bits, in Base64, and a little more: what one message to the host can hold. */
const MAX_AUDIO = 27_000_000;
const MAX_REPLY = 1_000_000;
const MAX_PIECE = 5000;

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
  /** A reply in the pieces it is read aloud in (hooks/use-speech.ts). */
  "voice.sentences": async (a) => sentences(speakableText(text(a.text, "text", MAX_REPLY)), 120),
  /** One of them as a WAV file; a model that fails leaves it to the computer's own voice (lib/voice/tts.ts). */
  "voice.speak": async (a) => {
    const said = text(a.text, "text", MAX_PIECE);
    const system = () => desktopCall<Uint8Array>("voice:system", { text: said, language: a.language });
    return (await localVoice()).speakWith ? speechOf(said).catch(system) : system();
  },
};
