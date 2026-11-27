/**
 * Realtime voice (docs/product/web.md#realtime-voice): what the page sends to POST /api/voice/realtime, checked once
 * where it enters, and the session settings the server gives OpenAI. Shared by the route and the page.
 */

/** The realtime model the call uses; the chat's model only picks the connection (its key). */
export const REALTIME_MODEL = "gpt-realtime";
/** Voices the realtime API offers. */
export const REALTIME_VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"] as const;
export type RealtimeVoice = (typeof REALTIME_VOICES)[number];

const MAX_SDP = 64_000;
const MAX_INSTRUCTIONS = 16_000;

export interface RealtimeRequest {
  /** The chat's `ext:` model id: which connection's key starts the call. */
  model: string;
  /** The page's WebRTC offer. */
  sdp: string;
  voice: RealtimeVoice;
  /** "auto" or a language code (Settings → Voice → Speech language), for transcribing what the user says. */
  language: string;
  instructions: string;
}

/** The request, or the reason it's refused. */
export function readRealtimeRequest(body: unknown): RealtimeRequest | string {
  if (!body || typeof body !== "object") return "A JSON body is required.";
  const b = body as Record<string, unknown>;
  if (typeof b.model !== "string" || !b.model.startsWith("ext:") || b.model.length > 300) return "model must be one of your connections' models.";
  if (typeof b.sdp !== "string" || !b.sdp.startsWith("v=0") || b.sdp.length > MAX_SDP) return "sdp must be a WebRTC offer.";
  const voice = b.voice === undefined ? "marin" : b.voice;
  if (!REALTIME_VOICES.includes(voice as RealtimeVoice)) return `voice must be one of ${REALTIME_VOICES.join(", ")}.`;
  const language = b.language === undefined ? "auto" : b.language;
  if (typeof language !== "string" || !/^(auto|[a-z]{2,3})$/.test(language)) return "language must be auto or a language code.";
  const instructions = b.instructions === undefined ? "" : b.instructions;
  if (typeof instructions !== "string" || instructions.length > MAX_INSTRUCTIONS) return `instructions must be text of at most ${MAX_INSTRUCTIONS} characters.`;
  return { model: b.model, sdp: b.sdp, voice: voice as RealtimeVoice, language, instructions };
}

/**
 * OpenAI's session settings: the model, the instructions, the voice, the user's speech transcribed (shown in the chat)
 * and semantic turn detection (it waits while a sentence sounds unfinished, like our own voice mode).
 */
export function realtimeSession(r: RealtimeRequest): Record<string, unknown> {
  return {
    type: "realtime",
    model: REALTIME_MODEL,
    ...(r.instructions ? { instructions: r.instructions } : {}),
    audio: {
      input: {
        transcription: { model: "gpt-4o-mini-transcribe", ...(r.language === "auto" ? {} : { language: r.language }) },
        turn_detection: { type: "semantic_vad" },
      },
      output: { voice: r.voice },
    },
  };
}
