/**
 * ngtr's Code sessions in the account (docs/product/sync.md#code-sessions): signed in, ngtr copies its sessions, in the
 * same compact form as the desktop app (web/src/lib/sync/code-sessions.ts), to `PUT /api/code-sessions`, so the web
 * app's Code page and the phone list them. Each run sends only what changed in its own host, so several ngtr runs on
 * one computer never delete each other's sessions. `"syncSessions": false` in ngtr.json turns it off.
 */

import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";

import type { AgentHost } from "@/lib/agent/host";
import type { CodeSession } from "@/lib/agent/protocol";
import { MAX_SESSIONS, snapshotSession, type SessionComputer, type SyncedCodeSession } from "@/lib/sync/code-session-copy";

/** A running turn changes its session many times a second: copy at most this often, as the desktop app does. */
const EVERY_MS = 5_000;
const COMPUTER_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** This computer as ngtr names itself in the account: a random id made once in ngtr's state folder, and its name. */
export function ngtrComputer(dir: string): SessionComputer {
  const file = path.join(dir, "computer-id.txt");
  let id = "";
  try {
    id = readFileSync(file, "utf8").trim();
  } catch {
    // made below
  }
  if (!COMPUTER_ID.test(id)) {
    id = randomBytes(16).toString("base64url");
    writeFileSync(file, id, { mode: 0o600 });
  }
  return { id, name: hostname().replace(/\.local$/, "").slice(0, 60) || "Computer", platform: process.platform };
}

/** What to send: the copies that changed since `sent`, and the sessions this run deleted or kept to the computer. */
export function sessionChanges(
  sessions: readonly CodeSession[],
  sent: ReadonlyMap<string, string>,
  projectName: (id: string) => string,
  computer: SessionComputer,
): { sessions: SyncedCodeSession[]; gone: string[]; next: Map<string, string> } {
  const next = new Map<string, string>();
  const changed: SyncedCodeSession[] = [];
  const gone: string[] = [];
  const recent = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const s of recent) {
    const copy = snapshotSession(s, projectName(s.projectId), computer);
    if (!copy) {
      // Kept to the computer, or nothing to show: a copy sent earlier (this run, or a run before it) goes.
      if (sent.get(s.id) !== "") gone.push(s.id);
      next.set(s.id, "");
      continue;
    }
    const json = JSON.stringify(copy);
    if (sent.get(s.id) === json) next.set(s.id, json);
    else if (changed.length < MAX_SESSIONS) {
      changed.push(copy);
      next.set(s.id, json);
    } else if (sent.has(s.id)) next.set(s.id, sent.get(s.id)!);
    // else: sent next time.
  }
  // Deleted in this run.
  for (const [id, json] of sent) if (!next.has(id) && json !== "") gone.push(id);
  return { sessions: changed, gone, next };
}

/**
 * Starts copying once the host's sessions are loaded; returns `flush` (send what's waiting, for the last change before
 * ngtr exits) and `stop`. Failures stay quiet and are sent again with the next change; a refused session (signed out,
 * a server without the route) stops it for the run.
 */
export function syncSessions(o: {
  host: AgentHost;
  computer: SessionComputer;
  projectName: (id: string) => string;
  put: (body: unknown) => Promise<Response>;
}): { flush: () => Promise<void>; stop: () => void } {
  let sent = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let running: Promise<void> | null = null;

  const send = async () => {
    timer = null;
    const view = o.host.snapshot();
    if (stopped || !view.loaded) return;
    const c = sessionChanges(Object.values(view.sessions), sent, o.projectName, o.computer);
    if (!c.sessions.length && !c.gone.length) return void (sent = c.next);
    const res = await o.put({ computer: o.computer, sessions: c.sessions, gone: c.gone }).catch(() => null);
    if (res?.ok) sent = c.next;
    else if (res && [401, 403, 404, 405].includes(res.status)) stop();
  };
  const run = () => (running ??= send().finally(() => (running = null)));
  const soon = () => {
    if (!stopped && !timer) timer = setTimeout(() => void run(), EVERY_MS);
  };
  const off = o.host.subscribe(soon);
  function stop() {
    stopped = true;
    off();
    if (timer) clearTimeout(timer);
  }
  void o.host.load().then(soon, () => {});
  return {
    flush: async () => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      await running;
      await run();
    },
    stop,
  };
}
