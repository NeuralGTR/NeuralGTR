/**
 * Realtime voice (docs/product/web.md#realtime-voice): what the page sends to POST /api/voice/realtime, checked once
 * where it enters, and the session settings the server gives OpenAI. Shared by the route and the page.
 */

/**
 * The realtime model the call uses unless Settings → Voice names another; the chat's model only picks the connection
 * (its key). The transcription model writes what the user says into the chat.
 */
export const REALTIME_MODEL = "gpt-realtime";
export const TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe";
/** A model id as a provider lists it: no spaces, quotes or slashes that could reach anything but the model field. */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
/** Voices the realtime API offers. */
export const REALTIME_VOICES = ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"] as const;
export type RealtimeVoice = (typeof REALTIME_VOICES)[number];

const MAX_SDP = 64_000;
const MAX_INSTRUCTIONS = 16_000;

export interface RealtimeRequest {
  /** The chat's `ext:` model id: which connection's key starts the call. */
  model: string;
  /** The page's WebRTC offer; null for the native app, which has no page and opens a WebSocket. */
  sdp: string | null;
  voice: RealtimeVoice;
  /** "auto" or a language code (Settings → Voice → Speech language), for transcribing what the user says. */
  language: string;
  instructions: string;
  /** The realtime model and the transcription model (Settings → Voice), today's defaults when not named. */
  realtimeModel: string;
  transcribeModel: string;
}

/** The request, or the reason it's refused. */
export function readRealtimeRequest(body: unknown): RealtimeRequest | string {
  if (!body || typeof body !== "object") return "A JSON body is required.";
  const b = body as Record<string, unknown>;
  if (typeof b.model !== "string" || !b.model.startsWith("ext:") || b.model.length > 300) return "model must be one of your connections' models.";
  const sdp = b.socket === true ? null : b.sdp;
  if (sdp !== null && (typeof sdp !== "string" || !sdp.startsWith("v=0") || sdp.length > MAX_SDP)) return "sdp must be a WebRTC offer.";
  const voice = b.voice === undefined ? "marin" : b.voice;
  if (!REALTIME_VOICES.includes(voice as RealtimeVoice)) return `voice must be one of ${REALTIME_VOICES.join(", ")}.`;
  const language = b.language === undefined ? "auto" : b.language;
  if (typeof language !== "string" || !/^(auto|[a-z]{2,3})$/.test(language)) return "language must be auto or a language code.";
  const instructions = b.instructions === undefined ? "" : b.instructions;
  if (typeof instructions !== "string" || instructions.length > MAX_INSTRUCTIONS) return `instructions must be text of at most ${MAX_INSTRUCTIONS} characters.`;
  const realtimeModel = b.realtimeModel === undefined || b.realtimeModel === "" ? REALTIME_MODEL : b.realtimeModel;
  if (typeof realtimeModel !== "string" || !MODEL_ID.test(realtimeModel)) return "realtimeModel must be a model id.";
  const transcribeModel = b.transcribeModel === undefined || b.transcribeModel === "" ? TRANSCRIBE_MODEL : b.transcribeModel;
  if (typeof transcribeModel !== "string" || !MODEL_ID.test(transcribeModel)) return "transcribeModel must be a model id.";
  return { model: b.model, sdp, voice: voice as RealtimeVoice, language, instructions, realtimeModel, transcribeModel };
}

/** Moments a second of the sound both ways on a WebSocket, 16 bits each: the one rate OpenAI takes there. */
export const SOCKET_RATE = 24_000;

/** What the native app opens its WebSocket with: a secret OpenAI made for one call, good for a minute. */
export interface SocketPass {
  secret: string;
  model: string;
}

/**
 * OpenAI's session settings: the model, the instructions, the voice, the user's speech transcribed (shown in the chat)
 * and semantic turn detection (it waits while a sentence sounds unfinished, like our own voice mode).
 */
export function realtimeSession(r: RealtimeRequest): Record<string, unknown> {
  // WebRTC settles the sound by itself.
  const format = r.sdp === null ? { format: { type: "audio/pcm", rate: SOCKET_RATE } } : {};
  return {
    type: "realtime",
    model: r.realtimeModel,
    ...(r.instructions ? { instructions: r.instructions } : {}),
    audio: {
      input: {
        ...format,
        transcription: { model: r.transcribeModel, ...(r.language === "auto" ? {} : { language: r.language }) },
        turn_detection: { type: "semantic_vad" },
      },
      output: { ...format, voice: r.voice },
    },
  };
}
