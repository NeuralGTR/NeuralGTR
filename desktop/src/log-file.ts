/**
 * The desktop app's log file (docs/operations/troubleshooting.md#logs): the main process's errors and warnings and
 * the agent host's output, one line each with the time, kept under LOG_MAX_BYTES with one older half beside it. The
 * writing and reading are the agent host's (web/src/lib/agent/node/diagnostics.ts), so every log reads the same. Keys
 * are never logged; a bug report runs the lines through `redact` before anyone sees them.
 */

import { LOG_MAX_BYTES, logTo, tailLog } from "@/lib/agent/node/diagnostics";

export { LOG_MAX_BYTES, tailLog };

/** Appends one entry. Never throws: a full disk or a read-only folder must not take the app down with it. */
export const appendLog = (file: string, level: "error" | "warn" | "info", text: string): void => logTo(file)(level, text);

/** Copies console.error and console.warn into the log, still printing them. */
export function logConsole(file: string): void {
  const log = logTo(file);
  for (const level of ["error", "warn"] as const) {
    const original = console[level].bind(console);
    console[level] = (...parts: unknown[]) => {
      original(...parts);
      log(level, ...parts);
    };
  }
}
