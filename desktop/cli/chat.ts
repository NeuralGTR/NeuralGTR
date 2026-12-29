/**
 * `ngtr chat` (docs/product/code.md#chats-in-ngtr): a plain conversation with a model in the terminal, without the
 * coding agent's project tools. The same server, models and keys as the rest of ngtr; the system prompt is the app's
 * chat prompt (who the model is, NeuralGTR's products, the user's date and place); web search runs on the server
 * (`web_search: "auto"` searches when a message needs it, as a chat with Auto search does). `@path` in a message
 * attaches a file, as in the agent. Chats are kept in ngtr's folder (`chats/`), so `ngtr chat -c` goes on with the last.
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";

import { LimitReached, streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { messageContent } from "@/lib/chat/attachment-content";
import { localityBlock } from "@/lib/chat/context";
import { identityBlock } from "@/lib/models/identity";
import { productsBlock } from "@/lib/models/products";
import type { Attachment, SearchInfo } from "@/types/chat";

import { mentionAttachments } from "./attach.js";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.chat", ngtrLocale);

export type SearchMode = "auto" | "on" | "off";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[];
  sources?: { n: number; title: string; url: string }[];
}

export interface SavedChat {
  id: string;
  title: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  turns: ChatTurn[];
}

/** The system prompt: the app's chat prompt for a terminal. */
export function chatSystem(model: ModelInfo | string, now: Date): string {
  const o = Intl.DateTimeFormat().resolvedOptions();
  return [
    identityBlock(model, "chat", "ngtr"),
    productsBlock({ here: "ngtr" }),
    localityBlock({ now, timeZone: o.timeZone || "UTC", locale: process.env.LANG?.split(".")[0]?.replace("_", "-") || o.locale || "en-US", location: "" }),
    "This chat is in a terminal (ngtr chat): Markdown shows as plain text, so keep formatting light (short lists, code in fenced blocks, no tables wider than a terminal), and nothing here can draw charts or run Python.",
  ].join("\n\n");
}

/** The request body for the next reply. */
export function chatBody(model: string, system: string, turns: ChatTurn[], search: SearchMode, vision: boolean): Record<string, unknown> {
  return {
    model,
    messages: [{ role: "system", content: system }, ...turns.map((t) => ({ role: t.role, content: t.role === "user" ? messageContent(t, { vision }) : t.content }))],
    web_search: search === "off" ? false : search,
    // Links in a message are read, as in a chat.
    read_links: true,
  };
}

const chatsDir = (dir: string) => path.join(dir, "chats");

export function saveChat(dir: string, chat: SavedChat): void {
  mkdirSync(chatsDir(dir), { recursive: true });
  // Attachments' text was sent already; only their names are kept, as a session keeps a mention.
  const turns = chat.turns.map((t) => (t.attachments ? { ...t, attachments: t.attachments.map((a) => ({ ...a, text: "", dataUrl: undefined })) } : t));
  writeFileSync(path.join(chatsDir(dir), `${chat.id}.json`), `${JSON.stringify({ ...chat, turns })}\n`, { mode: 0o600 });
}

export function lastChat(dir: string): SavedChat | null {
  let names: string[];
  try {
    names = readdirSync(chatsDir(dir)).filter((n) => n.endsWith(".json"));
  } catch {
    return null;
  }
  const chats = names.flatMap((n) => {
    try {
      return [JSON.parse(readFileSync(path.join(chatsDir(dir), n), "utf8")) as SavedChat];
    } catch {
      return [];
    }
  });
  return chats.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

const titleOf = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 60) || "Chat";

export interface ChatOptions {
  dir: string;
  root: string;
  models: ModelInfo[];
  model: string;
  search: SearchMode;
  /** A first message; with `once`, the only one (the reply goes to stdout and ngtr exits). */
  first: string;
  once: boolean;
  resume: SavedChat | null;
  out: NodeJS.WriteStream;
  err: NodeJS.WriteStream;
}

/**
 * The exit code of `ngtr -p` and `ngtr chat -p` when a usage limit stopped them (sysexits' EX_TEMPFAIL: try again
 * later), so a script tells it apart from a failure (docs/product/code.md#ngtr-for-scripts).
 */
export const EXIT_LIMITED = 75;

const help = () => say("newStartsOverModelId");

/** Runs the chat; resolves to the exit code. */
export async function runChat(o: ChatOptions): Promise<number> {
  let model = o.model;
  let search = o.search;
  const fresh = (): SavedChat => ({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, title: "", model, createdAt: Date.now(), updatedAt: Date.now(), turns: [] });
  let chat = o.resume ?? fresh();
  const dim = (t: string) => (o.err.isTTY ? `\x1b[2m${t}\x1b[0m` : t);
  let limited = false;

  const send = async (text: string, signal: AbortSignal): Promise<boolean> => {
    const { attachments, errors } = await mentionAttachments(text, o.root);
    for (const e of errors) o.err.write(`${dim(e)}\n`);
    const info = o.models.find((m) => m.id === model);
    chat.turns.push({ role: "user", content: text, ...(attachments.length ? { attachments } : {}) });
    let reply = "";
    let thinking = false;
    let found: SearchInfo | null = null;
    try {
      await streamCompletion(
        chatBody(model, chatSystem(info ?? model, new Date()), chat.turns, search, info?.vision !== false),
        {
          onDelta: (d) => {
            if (thinking) o.err.write("\n");
            thinking = false;
            reply += d;
            o.out.write(d);
          },
          onReasoning: () => {
            if (!thinking && !reply && o.err.isTTY) o.err.write(dim("thinking…"));
            thinking = true;
          },
          onSearch: (s) => {
            if (s.status === "searching" && !found) o.err.write(`${dim(`Searching the web${s.queries?.length ? `: ${s.queries.join(" · ")}` : ""}…`)}\n`);
            found = s;
          },
          onRetry: (note) => note && o.err.write(`${dim(note)}\n`),
          onRestart: () => {
            reply = "";
            o.out.write("\n");
          },
          onFinish: () => {},
        },
        signal,
      );
    } catch (e) {
      if (signal.aborted) {
        o.err.write(`\n${dim("Stopped.")}\n`);
      } else {
        chat.turns.pop();
        limited = e instanceof LimitReached;
        o.err.write(`\nngtr: ${e instanceof Error ? e.message : String(e)}\n`);
        return false;
      }
    }
    // Only the sources the reply cites ([n]), as the app's source list leads with them.
    const sources = ((found as SearchInfo | null)?.sources ?? []).filter((x) => reply.includes(`[${x.n}]`)).map(({ n, title, url }) => ({ n, title, url }));
    o.out.write(reply.endsWith("\n") ? "" : "\n");
    if (sources.length) o.err.write(`${dim(sources.map((s) => `[${s.n}] ${s.title} ${s.url}`).join("\n"))}\n`);
    chat.turns.push({ role: "assistant", content: reply, ...(sources.length ? { sources } : {}) });
    chat = { ...chat, model, title: chat.title || titleOf(text), updatedAt: Date.now() };
    saveChat(o.dir, chat);
    return true;
  };

  if (o.once) {
    const stop = new AbortController();
    process.once("SIGINT", () => stop.abort());
    return (await send(o.first, stop.signal)) ? 0 : limited ? EXIT_LIMITED : 1;
  }

  o.err.write(`${dim(`ngtr chat · ${model}${o.resume ? ` · going on with "${chat.title}"` : ""} · ${help()}`)}\n`);
  const rl = readline.createInterface({ input: process.stdin, output: o.err, terminal: !!process.stdin.isTTY });
  let replying: AbortController | null = null;
  // Ctrl+C stops a reply; at the prompt it ends the chat.
  rl.on("SIGINT", () => (replying ? replying.abort() : rl.close()));
  let next = o.first;
  try {
    for (;;) {
      const line = next || (await rl.question("\n› ").catch(() => null));
      next = "";
      if (line === null) break;
      const text = line.trim();
      if (!text) continue;
      if (text === "/exit" || text === "/quit") break;
      if (text === "/help") {
        o.err.write(`${dim(help())}\n`);
        continue;
      }
      if (text === "/new") {
        chat = fresh();
        o.err.write(`${dim("New chat.")}\n`);
        continue;
      }
      const cmd = /^\/(model|search)(?:\s+(\S+))?$/.exec(text);
      if (cmd) {
        if (cmd[1] === "model") {
          if (!cmd[2]) o.err.write(`${dim(`Model: ${model}. Models: ${o.models.map((m) => m.id).join(", ")}`)}\n`);
          else if (o.models.some((m) => m.id === cmd[2])) {
            model = cmd[2];
            o.err.write(`${dim(`Now ${model}.`)}\n`);
          }
          else o.err.write(`${dim(`No model ${cmd[2]}. ngtr models lists them.`)}\n`);
        } else if (cmd[2] === "auto" || cmd[2] === "on" || cmd[2] === "off") {
          search = cmd[2];
          o.err.write(`${dim(`Web search: ${search}.`)}\n`);
        } else o.err.write(`${dim("/search auto, on or off.")}\n`);
        continue;
      }
      replying = new AbortController();
      await send(text, replying.signal);
      replying = null;
    }
  } finally {
    rl.close();
  }
  return 0;
}
