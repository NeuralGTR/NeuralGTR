import type { OutgoingMessage } from "@/lib/chat/api-client";
import { messageContent, messageText } from "@/lib/chat/attachments";
import { toolArguments } from "@/lib/chat/code-tool";
import type { ChatMessage } from "@/types/chat";

/**
 * A stored message as the model server receives it (OpenAI format, tool calls included). `reasoning`: it belongs to the
 * turn being answered, so the reasoning that led to its calls goes back with them (docs/product/providers.md#reasoning-between-tool-steps).
 */
export function outgoing(m: ChatMessage, opts: { vision?: boolean; video?: boolean; reasoning?: boolean } = {}): OutgoingMessage {
  if (m.codeRun?.toolCallId) return { role: "tool", tool_call_id: m.codeRun.toolCallId, content: messageText(m) };
  if (m.role === "assistant" && m.toolCalls?.length)
    return {
      role: "assistant",
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: toolArguments(c.name, c.arguments) } })),
      ...(opts.reasoning && m.reasoning ? { reasoning_content: m.reasoning } : {}),
    };
  return { role: m.role, content: messageContent(m, opts) };
}

/**
 * In a shared chat the model sees who said what: each person's message starts with their name
 * (your unsent ones with `selfName`). Other messages are unchanged.
 */
export function withSpeakers(messages: ChatMessage[], selfName: string): ChatMessage[] {
  return messages.map((m) =>
    m.role === "user" && !m.codeRun && m.content ? { ...m, content: `${m.author?.name ?? selfName}: ${m.content}` } : m,
  );
}
