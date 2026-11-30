/**
 * Long tool results kept whole (docs/product/web.md#long-tool-results), in chats and NeuralGTR Code. A
 * fetched page, Python output, a command's or MCP tool's result longer than the model should read at once
 * is cut to its head and tail for the model, and the whole text is kept in this browser (IndexedDB, 7 days)
 * under an id. The cut note names the id and the `read_output` tool, which reads lines of it or finds the
 * lines that match, so nothing in the middle is lost.
 */
import { translator } from "@/lib/i18n/core";

/** How long a saved output is kept after it was written. */
export const OUTPUT_KEEP_MS = 7 * 24 * 60 * 60_000;

/** Code's limits for what the model reads at once (about 2,000 lines / 50 KB). */
export const CODE_OUTPUT_CHARS = 50_000;
export const CODE_OUTPUT_LINES = 2000;

/** The most one read_output call returns. */
const READ_LINES = 2000;
const READ_CHARS = 50_000;
const MAX_MATCHES = 200;

export const READ_OUTPUT_TOOL = {
  type: "function",
  function: {
    name: "read_output",
    description:
      "Read the whole text of a tool result that was cut because it was long (its note gives the id). Give offset and limit to read lines, or pattern to list the lines that match (with their line numbers), then read around them.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The output id from the cut note" },
        offset: { type: "integer", description: "First line to read, 1-based (default 1)" },
        limit: { type: "integer", description: `How many lines (default 400, at most ${READ_LINES})` },
        pattern: { type: "string", description: "A regular expression (or plain text) to find lines instead of reading a range" },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
} as const;

export const isOutputTool = (name: string) => name === "read_output";

/** What the transcript shows for a read_output call. */
export function describeOutputCall(args: Record<string, unknown>): string {
  const t = translator("code");
  return typeof args.pattern === "string" && args.pattern ? t("savedOutput.searched", { pattern: args.pattern }) : t("savedOutput.read");
}

/**
 * The text the model reads for a result: the whole of it when it fits, else its first and last lines
 * (40% / 60%, whole lines) with a note naming `id`. `cut` says whether the full text needs saving.
 */
export function cutOutput(text: string, id: string, maxChars: number, maxLines = Infinity): { text: string; cut: boolean } {
  const lines = text.split("\n");
  if (text.length <= maxChars && lines.length <= maxLines) return { text, cut: false };
  const budgetLines = Math.min(maxLines, lines.length);
  const headBudget = Math.floor(maxChars * 0.4);
  const tailBudget = maxChars - headBudget;
  const head: string[] = [];
  let used = 0;
  for (const l of lines) {
    if (head.length >= Math.floor(budgetLines * 0.4) || used + l.length + 1 > headBudget) break;
    head.push(l);
    used += l.length + 1;
  }
  const tail: string[] = [];
  used = 0;
  for (let i = lines.length - 1; i >= head.length; i--) {
    const l = lines[i];
    if (tail.length >= budgetLines - head.length - 1 || used + l.length + 1 > tailBudget) break;
    tail.unshift(l);
    used += l.length + 1;
  }
  // One line longer than the whole budget (minified code, a JSON blob): keep its characters instead.
  if (!head.length && !tail.length) {
    const kept = `${text.slice(0, headBudget)}\n…\n${text.slice(-tailBudget)}`;
    return { text: `${kept}\n${note(id, lines.length, lines.length, text.length)}`, cut: true };
  }
  const missing = lines.length - head.length - tail.length;
  return {
    text: [...head, note(id, missing, lines.length, text.length, head.length + 1), ...tail].join("\n"),
    cut: true,
  };
}

const note = (id: string, missing: number, total: number, chars: number, from?: number) =>
  `[... ${missing.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} lines cut${from ? ` (from line ${from})` : ""}; ${chars.toLocaleString("en-US")} characters in all. The whole output is saved: call read_output with id "${id}" and offset/limit to read lines, or pattern to find lines.]`;

/** One read_output call over a saved text. */
export function readOutput(full: string, args: Record<string, unknown>): string {
  const lines = full.split("\n");
  const num = (i: number) => `${String(i + 1).padStart(6)}\t${lines[i]}`;
  if (typeof args.pattern === "string" && args.pattern) {
    let re: RegExp;
    try {
      re = new RegExp(args.pattern, "i");
    } catch {
      re = new RegExp(args.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }
    const hits: string[] = [];
    let chars = 0;
    for (let i = 0; i < lines.length && hits.length < MAX_MATCHES; i++) {
      if (!re.test(lines[i])) continue;
      const line = num(i).slice(0, 500);
      if (chars + line.length > READ_CHARS) break;
      hits.push(line);
      chars += line.length + 1;
    }
    if (!hits.length) return `No lines match ${args.pattern} (${lines.length} lines).`;
    return `${hits.join("\n")}${hits.length >= MAX_MATCHES ? `\n[first ${MAX_MATCHES} matches]` : ""}`;
  }
  const offset = Math.max(1, Math.floor(Number(args.offset) || 1));
  const limit = Math.min(READ_LINES, Math.max(1, Math.floor(Number(args.limit) || 400)));
  if (offset > lines.length) return `The output has ${lines.length} lines; offset ${offset} is past the end.`;
  const out: string[] = [];
  let chars = 0;
  let i = offset - 1;
  for (; i < lines.length && i < offset - 1 + limit; i++) {
    const line = num(i);
    if (chars + line.length > READ_CHARS && out.length) break;
    out.push(line);
    chars += line.length + 1;
  }
  return `${out.join("\n")}${i < lines.length ? `\n[lines ${offset}-${i} of ${lines.length}; read on with offset ${i + 1}]` : `\n[end of output, ${lines.length} lines]`}`;
}

// --- The saved texts: this browser only (never synced or shared), with this page's copy as a fallback. ---

const DB = "neuralgtr-outputs";
const STORE = "outputs";
type Saved = { text: string; at: number };
const memory = new Map<string, Saved>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** Keeps an output's whole text and drops ones older than OUTPUT_KEEP_MS. Never throws. */
export async function saveOutput(id: string, text: string): Promise<void> {
  const now = Date.now();
  memory.set(id, { text, at: now });
  for (const [k, v] of memory) if (now - v.at > OUTPUT_KEEP_MS) memory.delete(k);
  await withStore("readwrite", (s) => s.put({ text, at: now } satisfies Saved, id)).catch(() => undefined);
  const all = await withStore<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).catch(() => [] as IDBValidKey[]);
  for (const key of all) {
    const v = await withStore<unknown>("readonly", (s) => s.get(key)).catch(() => null);
    if (v && typeof v === "object" && now - (v as Saved).at > OUTPUT_KEEP_MS) await withStore("readwrite", (s) => s.delete(key)).catch(() => undefined);
  }
}

/** A saved output's whole text, or null when this browser doesn't have it (another device, or older than 7 days). */
export async function loadOutput(id: string): Promise<string | null> {
  const hit = memory.get(id);
  if (hit) return hit.text;
  const v = await withStore<unknown>("readonly", (s) => s.get(id)).catch(() => null);
  if (!v || typeof v !== "object" || typeof (v as Saved).text !== "string") return null;
  return (v as Saved).text;
}

/** Runs a read_output call: the saved text's lines or matches, or why it can't. */
export async function runOutputTool(args: Record<string, unknown>): Promise<{ output: string; ok: boolean }> {
  const id = typeof args.id === "string" ? args.id.trim() : "";
  if (!id) return { output: "id is required: the id from the cut note.", ok: false };
  const full = await loadOutput(id);
  if (full === null) return { output: `No saved output "${id}" here: it was made on another device or is older than 7 days. Run the tool again if you need it.`, ok: false };
  return { output: readOutput(full, args), ok: true };
}

/**
 * The text the model gets for a tool result: cut and saved when it's long. `outputId` is set when it was
 * saved, so the caller can keep it with the result and offer read_output.
 */
export async function keepWhole(text: string, newId: () => string, maxChars: number, maxLines?: number): Promise<{ output: string; outputId?: string }> {
  const id = newId();
  const r = cutOutput(text, id, maxChars, maxLines);
  if (!r.cut) return { output: text };
  await saveOutput(id, text);
  return { output: r.text, outputId: id };
}
