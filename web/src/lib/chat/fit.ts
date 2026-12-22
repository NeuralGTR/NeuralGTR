/**
 * Keeping a chat's or a Code session's request inside the model's window (docs/product/web.md#context,
 * docs/product/code.md#compaction): how many characters fit, learned
 * from what the provider counted (text varies from under 2 to over 4 characters a token), and shortening what is sent
 * so a long turn always fits instead of ending in the provider's "context size exceeded". Pure apart from what it
 * learned about each model, so it is tested without one.
 */

import type { ContentPart } from "@/lib/chat/attachment-content";

export type Message = {
  role: string;
  content: string | ContentPart[] | null;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
  tool_call_id?: string;
  /** The reasoning that led to `tool_calls`, for models that go on from it (docs/product/providers.md#reasoning-between-tool-steps). */
  reasoning_content?: string;
};

export interface ContextOverflow {
  requested: number;
  limit: number;
}

/**
 * The token counts in a server's "request too big for the context" error, or null when it
 * is another error. Knows llama-server, OpenAI / vLLM and Anthropic wording.
 */
export function contextOverflow(error: unknown): ContextOverflow | null {
  const text = error instanceof Error ? error.message : String(error);
  const num = (s: string) => Number(s.replace(/,/g, ""));
  // llama-server: "request (318623 tokens) exceeds the available context size (262144 tokens)"
  let m = text.match(/request \(([\d,]+) tokens\) exceeds the available context size \(([\d,]+) tokens\)/i);
  if (m) return { requested: num(m[1]), limit: num(m[2]) };
  // OpenAI / vLLM: "maximum context length is 128000 tokens. However, your messages resulted in 150000 tokens"
  m = text.match(/maximum context length is ([\d,]+) tokens[\s\S]*?(?:resulted in|requested) ([\d,]+) tokens/i);
  if (m) return { requested: num(m[2]), limit: num(m[1]) };
  // Anthropic: "prompt is too long: 250000 tokens > 200000 maximum"
  m = text.match(/prompt is too long: ([\d,]+) tokens > ([\d,]+) maximum/i);
  if (m) return { requested: num(m[1]), limit: num(m[2]) };
  return null;
}

/** How much to scale the document budget after an overflow: the overshoot, with a 15% margin. */
export const shrinkFor = ({ requested, limit }: ContextOverflow) => Math.min(0.85, (limit / Math.max(requested, 1)) * 0.85);

/** Characters a token until the provider has counted a request: careful, so code and logs rarely overflow. */
export const CHARS_PER_TOKEN = 3;
const FEWEST_CHARS_PER_TOKEN = 1;

/** The longest reply a step may write. */
const MAX_REPLY_TOKENS = 8192;
/** A step's reply room: at most a quarter of a small window. */
export const replyTokens = (contextTokens: number) => Math.max(512, Math.min(MAX_REPLY_TOKENS, Math.floor(contextTokens / 4)));

/** How much of the budget each further try after an overflow keeps. */
export const SHRINK_STEPS = [1, 0.85, 0.7, 0.5, 0.35] as const;
export const MAX_OVERFLOWS = SHRINK_STEPS.length - 1;

/** What each model's provider showed: characters a token in this work, and a window smaller than its listing says. */
const learned = new Map<string, { perToken?: number; window?: number }>();

/** Notes a request's size as the provider counted it. A small one says little (the chat template is most of it). */
export function learnDensity(model: string, chars: number, tokens: number): void {
  if (tokens < 2000 || chars < 6000) return;
  learned.set(model, { ...learned.get(model), perToken: Math.min(CHARS_PER_TOKEN, Math.max(FEWEST_CHARS_PER_TOKEN, chars / tokens)) });
}

/** Notes what an overflow said: the count and the window when the error names them, else that this many characters were too many. */
export function learnOverflow(model: string, chars: number, contextTokens: number, error: unknown): void {
  const said = contextOverflow(error);
  if (!said) return learnDensity(model, chars, contextTokens);
  learnDensity(model, chars, said.requested);
  if (said.limit >= 1000 && said.limit < contextTokens) learned.set(model, { ...learned.get(model), window: said.limit });
}

export const charsPerToken = (model: string) => learned.get(model)?.perToken ?? CHARS_PER_TOKEN;
export const windowOf = (model: string, contextTokens: number) => Math.min(contextTokens, learned.get(model)?.window ?? contextTokens);

/** The characters a request's messages may have: the window less the reply and the tools' own descriptions. */
export function messageBudget(model: string, contextTokens: number, toolChars: number, shrinks = 0): number {
  const window = windowOf(model, contextTokens);
  const chars = (window - replyTokens(window)) * charsPerToken(model) - toolChars;
  // The estimate can be off for a tiny window, so it never starts below 8,000: an overflow then shrinks it.
  return Math.floor(Math.max(8000, chars * 0.97) * SHRINK_STEPS[Math.min(shrinks, MAX_OVERFLOWS)]);
}

// An image counts as about 1,000 tokens' worth of characters, not its data URL's length.
const contentChars = (c: Message["content"]) =>
  typeof c === "string" ? c.length : (c ?? []).reduce((n, p) => n + (p.type === "text" ? p.text.length : 4000), 0);
const oneChars = (m: Message) => contentChars(m.content) + (m.reasoning_content?.length ?? 0) + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0);

/** About how many characters the messages are, tool calls included. */
export const messageChars = (messages: readonly Message[]) => messages.reduce((n, m) => n + oneChars(m), 0);

/** The note on a tool result that was cut and saved whole (lib/tools/tool-output.ts), kept so the model can still read the rest. */
const savedNote = (text: string) => /\[\.\.\. [^\n]*call read_output with id "[^"]+"[^\n]*\]/.exec(text)?.[0];

const HEAD = 300;
const head = (text: string, what: string) => `${text.slice(0, HEAD)}\n${savedNote(text.slice(HEAD)) ?? `[older ${what} shortened to save space]`}`;

/** Keeps the start and the end of a text that is too long on its own. */
function ends(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const saved = savedNote(text);
  const room = Math.max(200, chars - 80 - (saved?.length ?? 0));
  const start = text.slice(0, Math.ceil(room * 0.6));
  const end = text.slice(-Math.floor(room * 0.4));
  const note = saved && !start.includes(saved) && !end.includes(saved) ? `\n${saved}` : "";
  return `${start}\n[… ${text.length - room} characters left out to fit the model's window …]${note}\n${end}`;
}

/** A call's arguments with its long texts (a whole file written) cut short, still valid JSON. */
function shortArguments(json: string): string {
  try {
    const args = JSON.parse(json) as Record<string, unknown>;
    return JSON.stringify(Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === "string" && v.length > HEAD * 2 ? head(v, "text") : v])));
  } catch {
    return json;
  }
}

/**
 * Fits the messages into about `budgetChars`, giving up the least needed first: tool outputs of earlier turns, then
 * the replies there, then the outputs, written files and reasoning of this turn's earlier steps, and only when that isn't
 * enough the middle of the latest results and of long messages. The system prompt stays whole.
 *
 * How much is cut goes in steps of 15% of the budget, not to the character: the same messages are cut the same way
 * for several steps, so what a server already read stays the same and isn't read again (a local model takes minutes).
 */
export function fitMessages(messages: readonly Message[], budgetChars: number): Message[] {
  const out = messages.map((m) => ({ ...m }));
  const over = messageChars(out) - budgetChars;
  if (over <= 0) return out;
  const quantum = Math.max(1, budgetChars * 0.15);
  let need = Math.ceil(over / quantum) * quantum;
  const change = (m: Message, next: Partial<Message>) => {
    const before = oneChars(m);
    Object.assign(m, next);
    need -= before - oneChars(m);
  };
  const lastUser = out.findLastIndex((m) => m.role === "user");
  const lastStep = Math.max(lastUser, out.findLastIndex((m) => m.role === "assistant"));

  for (const [role, what] of [["tool", "output"], ["assistant", "text"]] as const)
    for (let i = 1; i < lastUser && need > 0; i++) {
      const m = out[i];
      if (m.role === role && typeof m.content === "string" && m.content.length > HEAD + 100) change(m, { content: head(m.content, what) });
    }
  for (let i = 1; i < lastStep && need > 0; i++) {
    const m = out[i];
    if (m.role === "tool" && typeof m.content === "string" && m.content.length > HEAD + 100) change(m, { content: head(m.content, "output") });
    else if (m.role === "assistant" && oneChars(m) > HEAD * 3)
      change(m, {
        ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c) => ({ ...c, function: { ...c.function, arguments: shortArguments(c.function.arguments) } })) } : {}),
        ...(m.reasoning_content && m.reasoning_content.length > HEAD ? { reasoning_content: `${m.reasoning_content.slice(0, HEAD)}…` } : {}),
      });
  }
  // Still over: the latest results and the long messages, the longest first. Only as much as is needed.
  let left = messageChars(out) - budgetChars;
  if (left <= 0) return out;
  const long = out.filter((m, i) => i > 0 && typeof m.content === "string" && m.content.length > 1000);
  for (const m of long.sort((a, b) => contentChars(b.content) - contentChars(a.content))) {
    if (left <= 0) break;
    const text = m.content as string;
    const share = Math.max(500, text.length - left);
    change(m, { content: ends(text, share) });
    left -= text.length - contentChars(m.content);
  }
  return out;
}
