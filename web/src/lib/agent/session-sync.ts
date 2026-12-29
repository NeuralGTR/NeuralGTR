/**
 * The desktop app's side of Code sessions in sync (docs/product/sync.md#code-sessions): while the app is signed in with
 * sync on, this computer's sessions are copied, compactly, into the synced list (lib/sync/code-sessions.ts), and the
 * account sync loop sends what changed. Only after the host's sessions have loaded, so a window that opens before them
 * never reads as "every session was deleted".
 */

import { codeView, loadSessions, onCodeView } from "@/lib/agent/sessions";
import { desktopCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { ownSnapshots, setSyncedCodeSessions, withOwn, type SessionComputer } from "@/lib/sync/code-sessions";

/** A running turn changes its session many times a second: copy at most this often. */
const EVERY_MS = 5_000;

/** Starts copying; returns the stop. */
export function syncOwnCodeSessions(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let computer: SessionComputer | null = null;
  let names = new Map<string, string>();

  const refreshProjects = async () => {
    const list = await desktopCall<CodeProject[]>("code:projects").catch(() => null);
    if (list) names = new Map(list.map((p) => [p.id, p.name]));
  };
  const copy = async () => {
    timer = null;
    const view = codeView();
    if (stopped || !computer || !view.loaded) return;
    const sessions = Object.values(view.sessions);
    // A project added since: look its name up again.
    if (sessions.some((s) => !names.has(s.projectId))) await refreshProjects();
    if (stopped) return;
    const own = ownSnapshots(sessions, (id) => names.get(id) ?? "", computer);
    setSyncedCodeSessions((list) => withOwn(list, own, computer!.id));
  };
  const soon = () => {
    if (!stopped && !timer) timer = setTimeout(() => void copy(), EVERY_MS);
  };
  const off = onCodeView(soon);

  void (async () => {
    // An older main process doesn't say which computer this is: then nothing is copied.
    const info = await desktopCall<{ computer?: SessionComputer }>("code:info").catch(() => null);
    computer = info?.computer ?? null;
    await refreshProjects();
    await loadSessions().catch(() => undefined);
    if (!stopped) void copy();
  })();

  return () => {
    stopped = true;
    off();
    if (timer) clearTimeout(timer);
  };
}
