/**
 * The tools a chat offers the model besides run_python (docs/product/web.md#tools): web search and page
 * reading (our server), memory (this browser's memory list) and, in NeuralGTR Desktop with computer access
 * on, the computer tools. Standard OpenAI tool calling, so they work with GTR, the user's own providers and
 * local models alike. use-chat.ts runs the calls and sends the results back.
 */

import { COMPUTER_PROMPT, COMPUTER_TOOLS, describeComputerCall, isComputerTool } from "@/lib/desktop/computer";

import { MEMORY_TOOLS, MEMORY_TOOLS_PROMPT, describeMemoryCall, isMemoryTool } from "./memory-tools";
import { WEB_TOOLS, WEB_TOOLS_PROMPT, describeWebCall, isWebTool } from "./web-tools";

export interface ChatToolSet {
  computer: boolean;
  web: boolean;
  memory: boolean;
}

/** Which tool sets a chat gets: web tools with search on (not during deep research, which searches itself), memory tools in chats that use memory. */
export function chatToolSet(o: { computer: boolean; webSearch: boolean; autoSearch: boolean; research: boolean; memory: boolean; privateOrShared: boolean }): ChatToolSet {
  return { computer: o.computer, web: (o.webSearch || o.autoSearch) && !o.research, memory: o.memory && !o.privateOrShared };
}

export function chatToolSpecs(set: ChatToolSet): unknown[] {
  return [...(set.web ? WEB_TOOLS : []), ...(set.memory ? MEMORY_TOOLS : []), ...(set.computer ? COMPUTER_TOOLS : [])];
}

/** The system-prompt lines for the offered sets. */
export function chatToolsPrompt(set: ChatToolSet): string {
  return [set.web ? WEB_TOOLS_PROMPT : "", set.memory ? MEMORY_TOOLS_PROMPT : "", set.computer ? COMPUTER_PROMPT : ""].filter(Boolean).join("\n");
}

/** Whether a call is one of the offered tools (anything else, e.g. a tool from an earlier setting, is ignored). */
export function offeredTool(name: string, set: ChatToolSet): boolean {
  return (set.web && isWebTool(name)) || (set.memory && isMemoryTool(name)) || (set.computer && isComputerTool(name));
}

export function describeToolCall(name: string, args: Record<string, unknown>, running = false): string {
  if (isWebTool(name)) return describeWebCall(name, args, running);
  if (isMemoryTool(name)) return describeMemoryCall(name, args);
  return describeComputerCall(name, args, running);
}

/** Rounds of tool calls and answers per message (each round can have several calls). */
export const MAX_TOOL_ROUNDS = 12;
