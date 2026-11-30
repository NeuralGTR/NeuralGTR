/**
 * The readable text of an error from our routes or a model server. Servers send a string
 * (`{"error": "..."}`), an OpenAI-style object (`{"error": {"message": "..."}}`) or a JSON body
 * as text; all of them become one sentence instead of "[object Object]".
 */
import { translator } from "@/lib/i18n/core";
export function errorText(error: unknown, fallback?: string): string {
  const t = translator("chat");
  fallback ??= t("errors.generic");
  if (typeof error === "string") {
    const text = error.trim();
    if (text.startsWith("{")) {
      try {
        return errorText((JSON.parse(text) as { error?: unknown }).error ?? JSON.parse(text), fallback);
      } catch {
        // Not JSON after all: show it as is.
      }
    }
    return text ? withHint(text) : fallback;
  }
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return errorText(error.message, fallback);
  }
  return fallback;
}

/** llama.cpp's GPU out-of-memory failure says nothing a user can act on; add what to do. */
function withHint(text: string): string {
  const t = translator("chat");
  return /speculative batch|Insufficient Memory|failed to compute graph/i.test(text)
    ? t("errors.outOfGpuMemory", { text })
    : text;
}
