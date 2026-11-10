import type { ChatMessage, ChatSettings, FinishReason, SearchInfo } from "@/types/chat";

export interface ModelInfo {
  id: string;
  /** Max tokens the model sees at once (prompt + reply), when the server reports it. */
  context_length?: number;
}

export async function fetchModels(): Promise<ModelInfo[]> {
  const res = await fetch("/api/models", { cache: "no-store" });
  const json = (await res.json()) as { data?: ModelInfo[]; error?: string };
  if (!res.ok) throw new Error(json.error ?? "Failed to load models");
  return json.data ?? [];
}

/** Asks GTR to name a chat from its first exchange; null keeps the current title. */
export async function fetchTitle(model: string, user: string, reply: string): Promise<string | null> {
  try {
    const res = await fetch("/api/title", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, user, reply }),
    });
    return ((await res.json()) as { title?: string | null }).title ?? null;
  } catch {
    return null;
  }
}

export interface Usage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

interface StreamHandlers {
  onDelta: (text: string) => void;
  onFinish: (reason: FinishReason, usage: Usage | null) => void;
  /** Web search progress, sent before the reply when `settings.webSearch` is on. */
  onSearch?: (info: SearchInfo) => void;
}

/** Streams a chat completion from the proxy, parsing OpenAI-style SSE chunks. */
export async function streamChat(
  messages: Pick<ChatMessage, "role" | "content">[],
  settings: ChatSettings,
  handlers: StreamHandlers,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      model: settings.model,
      messages,
      temperature: settings.temperature,
      max_tokens: settings.maxTokens,
      stream: true,
      web_search: settings.webSearch ? "on" : settings.autoSearch ? "auto" : false,
      // Ask for exact token counts in a final chunk (OpenAI convention; ignored by servers without it).
      stream_options: { include_usage: true },
    }),
  });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Request failed (${res.status})`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finish: FinishReason = null;
  let usage: Usage | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";
    for (const event of events) {
      const line = event.trim();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      const chunk = JSON.parse(data) as {
        choices?: { delta: { content?: string }; finish_reason: FinishReason }[];
        usage?: Usage | null;
        neuralgtr?: { search?: SearchInfo };
        error?: string;
      };
      if (chunk.error) throw new Error(chunk.error);
      if (chunk.neuralgtr?.search) handlers.onSearch?.(chunk.neuralgtr.search);
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (choice?.delta.content) handlers.onDelta(choice.delta.content);
      if (choice?.finish_reason) finish = choice.finish_reason;
    }
  }
  handlers.onFinish(finish, usage);
}
