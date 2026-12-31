/**
 * NeuralGTR's own use of models that speak, transcribe or decide (docs/product/local-models.md#speech-transcription-and-decisions):
 * requests to the gateway, which loads the model first, with what the page sent checked here and the answers given back
 * as plain values. Needs nothing of the app, like local-core.ts.
 */

import type { Decision } from "@/lib/models/local-jobs";

export interface Gateway {
  url: string;
  key: string;
}

/** Long enough for a chapter read aloud; the engine has its own limit on a single request too. */
const MAX_TEXT = 100_000;
/** An hour of 16 kHz speech, with room to spare. */
const MAX_AUDIO = 120 * 1024 * 1024;
const MAX_QUESTIONS = 20;
/** Loading the model is part of the first answer. */
const TIMEOUT = 600_000;

const bad = () => new Error("Invalid request.");
const text = (v: unknown, max = MAX_TEXT): string => {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw bad();
  return v;
};

async function post(g: Gateway, path: string, body: string | FormData): Promise<Response> {
  const res = await fetch(`${g.url}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${g.key}`, ...(typeof body === "string" ? { "content-type": "application/json" } : {}) },
    body,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (res.ok) return res;
  const said = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  throw new Error(typeof said?.error?.message === "string" ? said.error.message : `HTTP ${res.status}`);
}

/** Text as a WAV file, in the voice named or the model's own. */
export async function speak(g: Gateway, model: string, a: { text?: unknown; voice?: unknown }): Promise<Uint8Array> {
  const voice = typeof a.voice === "string" && a.voice ? text(a.voice, 100) : undefined;
  const res = await post(g, "/audio/speech", JSON.stringify({ model, input: text(a.text), response_format: "wav", ...(voice ? { voice } : {}) }));
  return new Uint8Array(await res.arrayBuffer());
}

/** A recording (WAV, MP3 or FLAC) as text. `language` is an ISO 639-1 code; without one the model hears which it is. */
export async function transcribe(g: Gateway, model: string, a: { audio?: unknown; language?: unknown; prompt?: unknown }): Promise<string> {
  if (!(a.audio instanceof Uint8Array) || !a.audio.length || a.audio.length > MAX_AUDIO) throw bad();
  const form = new FormData();
  form.set("model", model);
  form.set("file", new Blob([new Uint8Array(a.audio)]), "speech.wav");
  form.set("response_format", "json");
  if (typeof a.language === "string" && /^[a-z]{2}$/.test(a.language)) form.set("language", a.language);
  if (typeof a.prompt === "string" && a.prompt.trim()) form.set("prompt", a.prompt.slice(-2000));
  const said = (await (await post(g, "/audio/transcriptions", form)).json()) as { text?: unknown };
  return typeof said.text === "string" ? said.text.trim() : "";
}

/** One question as the page sends it: yes or no, one of some labels, or a level from the lowest to the highest. */
function question(q: unknown): Record<string, unknown> {
  const { type, ask, options } = (q ?? {}) as { type?: unknown; ask?: unknown; options?: unknown };
  const instructions = text(ask, 4000);
  if (type === "noul") return { type, instructions };
  if ((type !== "choice" && type !== "score") || !Array.isArray(options)) throw bad();
  const names = [...new Set(options.map((o) => text(o, 500).trim()))];
  if (names.length < 2 || names.length > (type === "score" ? 10 : 50)) throw bad();
  return { type, instructions, criteria: type === "score" ? names : Object.fromEntries(names.map((n) => [n, null])) };
}

/** Typed questions about a text, each answered with probabilities, in the order they were asked. */
export async function decide(g: Gateway, model: string, a: { state?: unknown; questions?: unknown }): Promise<Decision[]> {
  if (!Array.isArray(a.questions) || !a.questions.length || a.questions.length > MAX_QUESTIONS) throw bad();
  const questions = Object.fromEntries(a.questions.map((q, i) => [`q${i + 1}`, question(q)]));
  const { answers } = (await (await post(g, "/systemone", JSON.stringify({ model, state: text(a.state), questions }))).json()) as { answers?: Record<string, Decision> };
  return Object.keys(questions).map((id) => {
    const answer = answers?.[id];
    if (!answer) throw new Error("The model left a question out.");
    return answer;
  });
}
