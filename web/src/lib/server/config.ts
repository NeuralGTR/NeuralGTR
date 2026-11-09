import "server-only";

/** Base URL of the NeuralGTR model server (`neuralgtr serve`). Server-side only. */
export const MODEL_API_URL = (process.env.NEURALGTR_API_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");
