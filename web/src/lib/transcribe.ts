/**
 * Speech to text with the local Whisper server, through /api/transcribe (docs/product/web.md#voice-input).
 * The recording goes as a form with the language ("auto" detects it) and a prompt: the end of the
 * chat, so names and terms in it are heard right. Nothing goes in the URL.
 */

export interface Transcript {
  text: string;
  /** The language Whisper heard (ISO 639-1), when it reports one. */
  language?: string;
}

/** Whether the local Whisper server is running. */
export async function whisperAvailable(): Promise<boolean> {
  if (typeof MediaRecorder === "undefined" && typeof AudioWorkletNode === "undefined") return false;
  try {
    const res = await fetch("/api/transcribe", { cache: "no-store" });
    return !!((await res.json()) as { available?: boolean }).available;
  } catch {
    return false;
  }
}

export async function transcribe(wav: Blob, { language = "auto", prompt = "", signal }: { language?: string; prompt?: string; signal?: AbortSignal } = {}): Promise<Transcript> {
  const form = new FormData();
  form.append("file", wav, "speech.wav");
  form.append("language", language || "auto");
  if (prompt) form.append("prompt", prompt);
  const res = await fetch("/api/transcribe", { method: "POST", body: form, signal });
  const json = (await res.json()) as { text?: string; language?: string; error?: string };
  if (!res.ok) throw new Error(json.error ?? "Transcription failed.");
  return { text: (json.text ?? "").trim(), language: json.language };
}
