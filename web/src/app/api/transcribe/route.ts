import { WHISPER_URL } from "@/lib/server/config";
import { gate } from "@/lib/server/accounts/http";
import { languageCode, speechText, type WhisperSegment } from "@/lib/voice/voice";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/** Whether the local Whisper server is running (the composer then records audio instead of using the browser's recognizer). */
export async function GET(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  try {
    const res = await fetch(`${WHISPER_URL}/`, { signal: AbortSignal.timeout(1500), cache: "no-store" });
    return Response.json({ available: res.ok });
  } catch {
    return Response.json({ available: false });
  }
}

const MAX_AUDIO = 50 * 1024 * 1024;
/** Whisper reads about 224 tokens of prompt; more is cut by the server anyway. */
const MAX_PROMPT = 1000;

/**
 * Speech to text on this machine: forwards a 16 kHz WAV recording to whisper.cpp's server.
 * Takes a form (`file`, `language`: a code or "auto", `prompt`: the end of the chat) or, as
 * before, the bare WAV. Returns `{ text, language }`; segments Whisper itself marks as silence,
 * and what it writes for noise ("[BLANK_AUDIO]", "Thanks for watching!"), are dropped.
 */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  let audio: Blob;
  let language = "auto";
  let prompt = "";
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof Blob)) return Response.json({ error: "No audio." }, { status: 400 });
    audio = file;
    const lang = String(form?.get("language") ?? "auto").toLowerCase();
    language = /^(?:auto|[a-z]{2,3})$/.test(lang) ? lang : "auto";
    prompt = String(form?.get("prompt") ?? "").slice(-MAX_PROMPT);
  } else {
    audio = await request.blob();
  }
  if (!audio.size) return Response.json({ error: "No audio." }, { status: 400 });
  if (audio.size > MAX_AUDIO) return Response.json({ error: errorText("voice.recordingTooLong") }, { status: 413 });
  const form = new FormData();
  form.append("file", new File([audio], "speech.wav", { type: "audio/wav" }));
  // verbose_json: the detected language and each segment's no-speech probability. The server is
  // started with --no-language-probabilities (scripts/serve/whisper.sh), which keeps this as fast as plain json.
  form.append("response_format", "verbose_json");
  form.append("temperature", "0");
  form.append("language", language);
  if (prompt) form.append("prompt", prompt);
  try {
    const res = await fetch(`${WHISPER_URL}/inference`, { method: "POST", body: form, signal: request.signal });
    if (!res.ok) return Response.json({ error: `Whisper server returned ${res.status}` }, { status: 502 });
    const json = (await res.json()) as { text?: string; language?: string; detected_language?: string; segments?: WhisperSegment[] };
    const text = json.segments ? speechText(json.segments) : speechText([{ text: json.text ?? "" }]);
    const heard = languageCode(json.detected_language ?? json.language) ?? (language === "auto" ? undefined : language);
    return Response.json({ text, ...(heard ? { language: heard } : {}) });
  } catch {
    return Response.json({ error: `Whisper server unreachable at ${WHISPER_URL}` }, { status: 502 });
  }
}
