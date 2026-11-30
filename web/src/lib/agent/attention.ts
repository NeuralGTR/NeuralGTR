/**
 * Attention (docs/product/desktop.md#attention): a sound and a system notification when a Code session needs your
 * answer or finishes its turn, while you're looking elsewhere. Each is switched on its own in Settings → Code (in
 * `ngtr`, `--no-bell` and `--no-notify`).
 *
 * This file only decides what to announce, from the host's `run.changed` events; whoever shows it (the page in a web
 * browser, `ngtr`'s full-screen interface) checks whether you're looking and makes the sound. The desktop app's main
 * process does the same in desktop/src/code/agent-host.ts (it can't import the web app's code).
 */

import type { RunView } from "./protocol";
import { translator } from "@/lib/i18n/core";

export interface AttentionSettings {
  /** A short sound. */
  sound: boolean;
  /** A system notification (in a terminal: the terminal's own, where it has them). */
  notify: boolean;
}

export const DEFAULT_ATTENTION: AttentionSettings = { sound: true, notify: true };

export interface Announcement {
  kind: "waiting" | "finished";
  session: string;
  title: string;
  body: string;
  /** How long the turn ran, in milliseconds (for `finished`). */
  ran?: number;
}

/** Turns runs starting, waiting and ending into announcements, once per wait and once per turn. */
export function attentionWatcher(): (id: string, run: RunView | null, title: string) => Announcement | null {
  const t = translator("code");
  const started = new Map<string, number>();
  const waiting = new Set<string>();
  return (id, run, title) => {
    const name = title.trim() || "A session";
    if (run) {
      if (!started.has(id)) started.set(id, Date.now());
      if (!run.pending) {
        waiting.delete(id);
        return null;
      }
      if (waiting.has(id)) return null;
      waiting.add(id);
      return { kind: "waiting", session: id, title: t("attention.waitingTitle"), body: t("attention.waitingBody", { name }) };
    }
    waiting.delete(id);
    const since = started.get(id);
    if (since === undefined) return null;
    started.delete(id);
    return { kind: "finished", session: id, title: t("attention.finishedTitle"), body: t("attention.finishedBody", { name }), ran: Date.now() - since };
  };
}

/**
 * Whether to announce when it can't be told whether you're looking (a terminal without focus reports): a question
 * always, a finished turn only after it ran long enough that you've likely looked away.
 */
export const LONG_TURN_MS = 20_000;
export const worthAnnouncing = (a: Announcement) => a.kind === "waiting" || (a.ran ?? 0) >= LONG_TURN_MS;
