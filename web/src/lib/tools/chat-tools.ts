/**
 * The tools a chat offers the model besides run_python (docs/product/web.md#tools): web search and page
 * reading (our server), memory (this browser's memory list) and, in NeuralGTR Desktop, the computer tools
 * (computer access on) and your MCP servers' tools (MCP in chats on), the user's own browser while the NeuralGTR
 * browser extension is connected, and picture and video generation when one of the user's providers offers it
 * (lib/media/media.ts) (lib/browser/client.ts). Standard OpenAI tool calling, so they
 * work with GTR, the user's own providers and local models alike. use-chat.ts runs the calls and sends the results back.
 */

import { BROWSER_PROMPT, USER_BROWSER_TOOLS, describeBrowserCall, isUserBrowserTool } from "@/lib/browser/tools";
import { computerPrompt, computerTools, describeComputerCall, isComputerTool } from "@/lib/desktop/computer";
import { HANDOFF_PROMPT, HANDOFF_TOOL, describeHandoffCall, isHandoffTool } from "@/lib/agent/handoff";
import { SCREEN_PROMPT, SCREEN_TOOLS, isScreenTool, screenControlKnown } from "@/lib/desktop/screen";
import { describeMediaCall, isMediaTool, mediaKindOf, mediaToolSpecs, type MediaKind } from "@/lib/media/media";

import { describeMcpCall, isMcpTool, mcpPrompt, mcpToolSpecs, type McpToolInfo } from "./mcp-tools";
import { MEMORY_TOOLS, MEMORY_TOOLS_PROMPT, describeMemoryCall, isMemoryTool } from "./memory-tools";
import { SKILL_TOOL, isSkillTool } from "./skill-tools";
import { WEB_TOOLS, WEB_TOOLS_PROMPT, describeWebCall, isWebTool } from "./web-tools";

export interface ChatToolSet {
  computer: boolean;
  /** Screen control (lib/desktop/screen.ts): with computer access on, while the desktop app has it on. */
  screen: boolean;
  /** The user's browser through the extension (lib/browser/tools.ts), offered while it is connected. */
  browser: boolean;
  web: boolean;
  memory: boolean;
  /** `recall` with the memory tools: only when some memories weren't given to the model (use-chat). */
  recall: boolean;
  /** The skill tool (lib/tools/skill-tools.ts); use-chat lists the skills in the prompt. */
  skills: boolean;
  /** Your MCP servers' tools (lib/tools/mcp-tools.ts); empty when MCP in chats is off. */
  mcp: readonly McpToolInfo[];
  /** What the user's providers can make (generate_image / generate_video); empty in private and shared chats. */
  media: readonly MediaKind[];
  /** continue_in_code (lib/agent/handoff.ts): the desktop app, never a private or shared chat. */
  code: boolean;
}

/** Which tool sets a chat gets: web tools with search on (not during deep research, which searches itself), memory tools in chats that use memory. */
export function chatToolSet(o: {
  computer: boolean;
  browser?: boolean;
  webSearch: boolean;
  autoSearch: boolean;
  research: boolean;
  memory: boolean;
  /** Some memories were left out of the prompt, so `recall` has something to find (default: offered). */
  memoryRecall?: boolean;
  skills?: boolean;
  mcp?: readonly McpToolInfo[];
  media?: readonly MediaKind[];
  privateOrShared: boolean;
  /** A model that sees can control the screen (lib/chat/image-describe.ts screenModel); false keeps the screen tools away. */
  seesScreen: boolean;
  /** Code is on this computer (the desktop app): the chat can hand its task to a Code session. */
  code?: boolean;
}): ChatToolSet {
  return {
    computer: o.computer,
    screen: o.computer && o.seesScreen && screenControlKnown(),
    browser: !!o.browser,
    web: (o.webSearch || o.autoSearch) && !o.research,
    memory: o.memory && !o.privateOrShared,
    recall: o.memory && !o.privateOrShared && o.memoryRecall !== false,
    skills: !!o.skills,
    mcp: o.mcp ?? [],
    // Not in shared chats (the others would spend the owner's provider) or private ones (the file would stay in this browser).
    media: o.privateOrShared ? [] : (o.media ?? []),
    // A private chat isn't kept, and a Code session would keep its words; a shared one is other people's too.
    code: !!o.code && !o.privateOrShared,
  };
}

export function chatToolSpecs(set: ChatToolSet): unknown[] {
  return [...(set.web ? WEB_TOOLS : []), ...(set.memory ? MEMORY_TOOLS.filter((t) => set.recall || t.function.name !== "recall") : []), ...(set.computer ? computerTools(set.screen) : []), ...(set.screen ? SCREEN_TOOLS : []), ...(set.browser ? USER_BROWSER_TOOLS : []), ...(set.skills ? [SKILL_TOOL] : []), ...mcpToolSpecs(set.mcp), ...mediaToolSpecs(set.media), ...(set.code ? [HANDOFF_TOOL] : [])];
}

/** The system-prompt lines for the offered sets. */
export function chatToolsPrompt(set: ChatToolSet): string {
  return [set.web ? WEB_TOOLS_PROMPT : "", set.memory ? MEMORY_TOOLS_PROMPT : "", set.computer ? computerPrompt(set.screen) : "", set.screen ? SCREEN_PROMPT : "", set.browser ? BROWSER_PROMPT : "", mcpPrompt(set.mcp), set.code ? HANDOFF_PROMPT : ""].filter(Boolean).join("\n");
}

/** Whether a call is one of the offered tools (anything else, e.g. a tool from an earlier setting, is ignored). */
export function offeredTool(name: string, set: ChatToolSet): boolean {
  return (set.web && isWebTool(name)) || (set.memory && isMemoryTool(name)) || (set.computer && isComputerTool(name) && (set.screen ? name !== "take_screenshot" : !isScreenTool(name))) || (set.browser && isUserBrowserTool(name)) || (set.skills && isSkillTool(name)) || (isMcpTool(name) && set.mcp.some((t) => t.name === name)) || (isMediaTool(name) && set.media.includes(mediaKindOf(name))) || (set.code && isHandoffTool(name));
}

export function describeToolCall(name: string, args: Record<string, unknown>, running = false): string {
  if (isWebTool(name)) return describeWebCall(name, args, running);
  if (isMemoryTool(name)) return describeMemoryCall(name, args);
  if (isUserBrowserTool(name)) return describeBrowserCall(name, args, running);
  if (isMcpTool(name)) return describeMcpCall(name, running);
  if (isMediaTool(name)) return describeMediaCall(name, args, running);
  if (isHandoffTool(name)) return describeHandoffCall(args, running);
  if (isSkillTool(name)) return `Using the skill ${String(args.name ?? "")}${typeof args.file === "string" ? ` (${args.file})` : ""}`;
  return describeComputerCall(name, args, running);
}

/**
 * What the model reads at once of a chat tool's result (lib/tools/tool-output.ts keeps the rest whole, for
 * read_output): Python output, a fetched page, a computer tool's result (a terminal command).
 */
export const PYTHON_OUTPUT_CHARS = 8000;
export const FETCH_OUTPUT_CHARS = 20_000;
export const COMPUTER_OUTPUT_CHARS = 30_000;
/** A page snapshot is already cut to about 24K characters at the extension (extension/src/snapshot.ts). */
export const BROWSER_OUTPUT_CHARS = 30_000;

/** The result of a call that didn't run because the message's tool rounds ran out (then one more reply, tools off). */
export const TOOL_LIMIT_NOTE =
  "Not run: this message used all its tool rounds, so tools are off now. Answer with what you have, and say what you couldn't check.";

/** Rounds of tool calls and answers per message (each round can have several calls). */
export const MAX_TOOL_ROUNDS = 12;
/** The most Settings → Tools allows. */
export const MAX_TOOL_ROUNDS_LIMIT = 40;

/** The rounds a chat may use (Settings → Tools, `toolRounds`), within 1 and the limit. */
export const toolRounds = (n: number | undefined) => Math.max(1, Math.min(MAX_TOOL_ROUNDS_LIMIT, Math.round(n ?? MAX_TOOL_ROUNDS) || MAX_TOOL_ROUNDS));
