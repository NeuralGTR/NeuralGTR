/**
 * What a local model can do (docs/product/local-models.md#speech-transcription-and-decisions), read from its files' headers
 * (gguf.ts), and which paths of the gateway and the local API that opens. Pure.
 *
 * Most models chat. Some only do one other job, and never appear in the chat picker: turn text into vectors, speak,
 * write down speech, or answer typed questions with probabilities. A chat model that hears also transcribes.
 */

import type { LocalJob } from "@/lib/models/local-jobs";

import type { GgufInfo } from "./gguf.js";

export type { LocalJob };

/** Decision models that also write text; the others answer `/v1/systemone` only (llama.cpp's server README). */
const DECIDES_AND_CHATS = new Set(["granite-switch"]);

/**
 * A model's jobs from its own header and its encoder's. Speech models are ordinary language models with a voice in the
 * second file, so only that file, or the tags their makers gave them, tells them from a chat model. One that both hears
 * and speaks holds a conversation, so it chats too.
 */
export function jobsOf(engine: "llama" | "mlx", info: GgufInfo | null, encoder: GgufInfo | null): LocalJob[] {
  if (engine === "mlx" || !info) return ["chat"];
  if (info.embed) return ["embed"];
  if (info.decision) return DECIDES_AND_CHATS.has(info.decision) ? ["chat", "decide"] : ["decide"];
  const reads = encoder?.encodes;
  if (reads?.speaks ? !reads.hears : info.task === "speak") return ["speak"];
  if (info.task === "listen") return ["listen"];
  return ["chat", ...(reads?.hears ? (["listen"] as const) : []), ...(reads?.speaks ? (["speak"] as const) : [])];
}

/** Speech models can't start without their second file; a chat model without one just doesn't read images. */
export const needsEncoder = (jobs: readonly LocalJob[]) => !jobs.includes("chat") && (jobs.includes("speak") || jobs.includes("listen"));

/** Each path, and the job it takes. */
const PATHS: Record<string, LocalJob> = {
  "/v1/chat/completions": "chat",
  "/v1/completions": "chat",
  "/v1/responses": "chat",
  "/v1/messages": "chat",
  "/v1/messages/count_tokens": "chat",
  "/v1/embeddings": "embed",
  "/v1/audio/speech": "speak",
  "/v1/audio/transcriptions": "listen",
  "/v1/systemone": "decide",
};

/** What the gateway passes to a model's engine. The local API for other apps forwards the same list (local-api-rules.ts). */
export const GATEWAY_PATHS = Object.keys(PATHS);

/** How an engine runs a model, as far as the paths care. */
export interface Runs {
  engine: "llama" | "mlx";
  jobs: readonly LocalJob[];
}

/** Why a model can't answer a path: the job it lacks, or the Responses API, which MLX's server doesn't have. Null when it can. */
export function refusal(path: string, m: Runs): LocalJob | "responses" | null {
  const job = PATHS[path];
  if (!m.jobs.includes(job)) return job;
  return m.engine === "mlx" && path === "/v1/responses" ? "responses" : null;
}

/** The paths a model answers, for the local API's model list (other apps pick a model that speaks their format). */
export const pathsFor = (m: Runs) => GATEWAY_PATHS.filter((p) => refusal(p, m) === null);

/** What a model reads and writes, in the form OpenRouter and llama-server list it, so a client knows what it may send. */
export function modalities(jobs: readonly LocalJob[], images: boolean): { input_modalities: string[]; output_modalities: string[] } {
  const writes = jobs.includes("chat") || jobs.includes("listen");
  return {
    input_modalities: [...(jobs.length === 1 && jobs[0] === "listen" ? [] : ["text"]), ...(images ? ["image"] : []), ...(jobs.includes("listen") ? ["audio"] : [])],
    output_modalities: [...(writes ? ["text"] : []), ...(jobs.includes("embed") ? ["embeddings"] : []), ...(jobs.includes("speak") ? ["audio"] : []), ...(jobs.includes("decide") ? ["decisions"] : [])],
  };
}

/**
 * OpenAI's own voice names. Apps send one because their format requires a voice; a local model has other voices, so its
 * default speaks instead of the request failing. Any other unknown name is the engine's to refuse.
 */
const OPENAI_VOICES = new Set(["alloy", "ash", "ballad", "cedar", "coral", "echo", "fable", "marin", "nova", "onyx", "sage", "shimmer", "verse"]);

export function speechRequest(body: Record<string, unknown>, voices: readonly string[]): Record<string, unknown> {
  const { voice, ...rest } = body;
  if (voice === undefined || (typeof voice === "string" && OPENAI_VOICES.has(voice) && !voices.includes(voice))) return rest;
  return { ...rest, voice };
}
