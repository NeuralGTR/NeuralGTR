/**
 * The desktop app's log file (docs/operations/troubleshooting.md#logs): the main process's errors and warnings and
 * the agent host's output, one line each with the time, kept under LOG_MAX_BYTES with one older half beside it.
 * The same rules as web/src/lib/agent/node/diagnostics.ts `logTo`, which the main process can't import. Keys are never
 * logged; a bug report runs the lines through `redact` before anyone sees them.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";

export const LOG_MAX_BYTES = 1024 * 1024;

/** Appends one entry. Never throws: a full disk or a read-only folder must not take the app down with it. */
export function appendLog(file: string, level: "error" | "warn" | "info", text: string): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    if (existsSync(file) && statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.1`);
    appendFileSync(file, `${new Date().toISOString()} ${level} ${text.trimEnd().replace(/\n/g, "\n    ")}\n`, { mode: 0o600 });
  } catch {
    // nowhere to say it
  }
}

/** The last `lines` lines, reaching into the older half when the current file is short. */
export function tailLog(file: string, lines = 200): string {
  const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8") : "").split("\n").filter((l) => l.length);
  let all = read(file);
  if (all.length < lines) all = [...read(`${file}.1`), ...all];
  return all.slice(-lines).join("\n");
}

const show = (p: unknown) => (p instanceof Error ? (p.stack ?? p.message) : typeof p === "string" ? p : String(p));

/** Copies console.error and console.warn into the log, still printing them. */
export function logConsole(file: string): void {
  for (const level of ["error", "warn"] as const) {
    const original = console[level].bind(console);
    console[level] = (...parts: unknown[]) => {
      original(...parts);
      appendLog(file, level, parts.map(show).join(" "));
    };
  }
}
