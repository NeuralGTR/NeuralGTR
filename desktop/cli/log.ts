import { watch } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import path from "node:path";

import type { AgentItem } from "@/lib/agent/loop";
import { applyLogEvent, readLog } from "@/lib/agent/node/session-log";
import type { CodeSession } from "@/lib/agent/protocol";

/**
 * `ngtr log` (docs/product/desktop.md#ngtr): a saved session replayed from a given message, then, with `--follow`, its
 * new messages, replies and tool calls as they are saved, from whichever ngtr is running it. It reads the session
 * files only, so it never changes a session or gets in the way of the one working on it.
 */

export type LogFormat = "text" | "stream-json";

/**
 * Turns a session's items, each time they are read, into what is new since the last read: your messages, the replies'
 * new text, a line per tool call once it ended, and errors. Items before index `from` (negative: from the end) are never
 * shown.
 */
export function logPrinter(format: LogFormat, from: number): (items: readonly AgentItem[]) => string {
  const shown = new Map<string, number>();
  let skip: Set<string> | null = null;
  const json = (e: Record<string, unknown>) => `${JSON.stringify(e)}\n`;
  return (items) => {
    // A negative `from` counts from the end, as the session is when first read.
    skip ??= new Set(items.slice(0, from < 0 ? Math.max(0, items.length + from) : from).map((it) => it.id));
    let out = "";
    for (const it of items) {
      if (skip.has(it.id)) continue;
      if (it.kind === "user" && !shown.has(it.id)) {
        shown.set(it.id, 1);
        const text = it.command ?? it.text;
        out += format === "text" ? `\n› ${text.replace(/\n/g, "\n  ")}\n\n` : json({ type: "user", id: it.id, text, ...(it.auto ? { auto: true } : {}) });
      } else if (it.kind === "assistant" && it.text.length > (shown.get(it.id) ?? 0)) {
        const delta = it.text.slice(shown.get(it.id) ?? 0);
        out += format === "text" ? delta : json({ type: "text", id: it.id, delta });
        shown.set(it.id, it.text.length);
      } else if (it.kind === "tool" && !shown.has(it.id) && it.status !== "waiting" && it.status !== "running") {
        shown.set(it.id, 1);
        if (format === "text") {
          const mark = it.status === "done" ? "✓" : it.status === "error" ? "✗" : "–";
          const why = it.status === "error" ? `: ${it.output.split("\n")[0].slice(0, 160)}` : it.status === "denied" ? " (denied)" : "";
          out += `\n  ${mark} ${it.name}${why}\n`;
        } else out += json({ type: "tool", id: it.id, name: it.name, args: it.args, status: it.status, output: it.output, ...(it.exitCode !== undefined ? { exit_code: it.exitCode } : {}) });
      } else if (it.kind === "error" && !shown.has(it.id)) {
        shown.set(it.id, 1);
        out += format === "text" ? `\n  ✗ ${it.text}\n` : json({ type: "error", id: it.id, text: it.text });
      }
    }
    return out;
  };
}

/**
 * Prints session `id`; with `follow`, keeps printing what each save adds until `signal` aborts. A session kept as a log
 * (`<id>.log`, docs/product/agent-host.md#session-logs) is replayed, then followed by reading only the bytes each save
 * appends; one kept whole (`<id>.json`) is read again on each save. Saves that replace a file are renames, so the folder
 * is watched rather than the file.
 */
export async function followSession(dir: string, id: string, o: { format: LogFormat; from: number; follow: boolean; write: (s: string) => void; signal: AbortSignal }): Promise<void> {
  const json = path.join(dir, `${id}.json`);
  const log = path.join(dir, `${id}.log`);
  const print = logPrinter(o.format, o.from);
  // The log as read so far: the session it builds, how many bytes were used, and a line not finished yet.
  let session: CodeSession | null = null;
  let offset = 0;
  let size = -1;
  const readTail = async (): Promise<boolean> => {
    let st;
    try {
      st = await stat(log);
    } catch {
      return false;
    }
    // Smaller than what was read: the log started over with a snapshot; read it from the top (printed items aren't repeated).
    if (st.size < size || st.size < offset) [session, offset] = [null, 0];
    size = st.size;
    if (st.size === offset) return true;
    const fh = await open(log, "r");
    try {
      const buf = Buffer.alloc(st.size - offset);
      await fh.read(buf, 0, buf.length, offset);
      const text = buf.toString("utf8");
      // Only whole lines: a save mid-append finishes its line before the next read.
      const end = text.lastIndexOf("\n") + 1;
      for (const e of readLog(text.slice(0, end))) session = applyLogEvent(session, e);
      offset += Buffer.byteLength(text.slice(0, end));
    } finally {
      await fh.close();
    }
    if (session) o.write(print(session.items));
    return true;
  };
  const read = async () => {
    try {
      if (await readTail()) return;
      const s = JSON.parse(await readFile(json, "utf8")) as CodeSession;
      if (Array.isArray(s.items)) o.write(print(s.items));
    } catch {
      // Mid-rename or deleted: the next save is read.
    }
  };
  await read();
  if (!o.follow || o.signal.aborted) return;
  await new Promise<void>((resolve) => {
    let reading = Promise.resolve();
    const watcher = watch(dir, (_event, name) => {
      if (name === `${id}.json` || name === `${id}.log`) reading = reading.then(read);
    });
    o.signal.addEventListener("abort", () => {
      watcher.close();
      void reading.then(() => resolve());
    });
  });
}
