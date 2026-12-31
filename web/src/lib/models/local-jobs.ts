/** What a local model does (desktop/src/local-jobs.ts works it out from the model's files). */
export type LocalJob = "chat" | "embed" | "speak" | "listen" | "decide";

/** The answer to one typed question about a text (docs/product/local-models.md#speech-transcription-and-decisions). */
export type Decision =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number }
  | { type: "score"; score: number; legend: Record<string, string>; probabilities: Record<string, number>; confidence: number };

/** What a Hugging Face search looks for; it has no task for decision models, so those are only recommended (`SPECIALISTS`). */
export type SearchJob = Exclude<LocalJob, "decide">;

/** The jobs a model can be tried at on its own (app/crates/ngtr-app/src/speech_trial.rs). */
export type SpecialistJob = Exclude<LocalJob, "chat">;

export interface Specialist {
  repo: string;
  name: string;
  job: SpecialistJob;
  /** The download at the size the app picks, its second file included, bytes. */
  size: number;
  /** The only language it reads aloud (ISO 639-1), when it can't read others. */
  reads?: string;
  /** Shown as it is: licenses keep their names in every language. */
  license: string;
}

/**
 * Models for one job to start from, smallest first within each (repositories, sizes and licenses checked 2026-12-22; all run on the
 * bundled llama-server). Only ones whose license allows any use, or says its limits in a file of its own.
 */
export const SPECIALISTS: readonly Specialist[] = [
  { repo: "ggml-org/Kokoro-82M-GGUF", name: "Kokoro 82M", job: "speak", reads: "en", size: 270_230_752, license: "Apache 2.0" },
  { repo: "ggml-org/Qwen3-ASR-0.6B-GGUF", name: "Qwen3-ASR 0.6B", job: "listen", size: 1_183_325_120, license: "Apache 2.0" },
  { repo: "ggml-org/Qwen3-ASR-1.7B-GGUF", name: "Qwen3-ASR 1.7B", job: "listen", size: 2_806_809_248, license: "Apache 2.0" },
  { repo: "ggml-org/d1-Omni-2B-GGUF", name: "d1 Omni 2B", job: "decide", size: 2_456_198_496, license: "LFM 1.0" },
  { repo: "ggml-org/NVIDIA-Nemotron-3.5-Decision-8B-GGUF", name: "Nemotron 3.5 Decision 8B", job: "decide", size: 5_765_711_136, license: "Apache 2.0" },
  { repo: "ggml-org/Clef-Flash-GGUF", name: "Clef Flash", job: "decide", size: 7_654_486_752, license: "Apache 2.0" },
  { repo: "Qwen/Qwen3-Embedding-0.6B-GGUF", name: "Qwen3 Embedding 0.6B", job: "embed", size: 639_150_592, license: "Apache 2.0" },
];
