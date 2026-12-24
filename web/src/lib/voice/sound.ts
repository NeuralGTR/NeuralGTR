/**
 * What voice mode listens and speaks with (hooks/use-voice-mode.ts): the page's own microphone and voices, or those of the
 * native app's window (lib/workspace/voice-sound.ts), which has no page.
 */

import { openMic, type Mic } from "@/lib/voice/mic";
import { openPageCall, type OpenCall } from "@/lib/voice/realtime-call";
import { speechEngine, type SpeechEngine } from "@/lib/voice/transcribe";
import { createSpeaker, outputLevel, warmUpVoice, type Speaker } from "@/lib/voice/tts";

export interface VoiceSound {
  engine(): Promise<SpeechEngine>;
  openMic(): Promise<Mic>;
  /** Speaks a reply chunk by chunk; `end` rejects when it couldn't be heard. */
  createSpeaker(o: { natural: boolean; lang?: string; signal: AbortSignal; onStart?: () => void }): Speaker;
  /** How loud what plays is, where that can be measured. */
  outputLevel(): number;
  /** Gets the natural voice ready while the user talks. */
  warmUp(): void;
  /** The line of a realtime call. */
  openCall: OpenCall;
}

export const PAGE_SOUND: VoiceSound = { engine: speechEngine, openMic, createSpeaker, outputLevel, warmUp: warmUpVoice, openCall: openPageCall };
