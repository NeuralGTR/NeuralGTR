/**
 * Sharing a Code session as a read-only link from ngtr (docs/product/sharing.md#code-session-links): `ngtr session
 * share|unshare` and `/share` inside a run both come here. The session is stripped by the app's own code (shareBody,
 * lib/agent/session-share.ts) before it leaves the computer, and goes only to the account's service ngtr signed in to.
 */

import type { CodeSession } from "@/lib/agent/protocol";

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";
import { shareBody } from "./sessions.js";
import type { Line } from "./tui.js";

const say = translator("ngtr.share", ngtrLocale);

/** The account's service, when ngtr is signed in to the one it uses (`ngtr login`): sharing goes there. */
export type AccountService = { origin: string; call: (path: string, init?: RequestInit) => Promise<Response> };

/** A call to the account's service: its JSON, or an error in plain words (the service's own, when it sent one). */
export async function serviceJson<T>(service: AccountService, path: string, init?: RequestInit): Promise<T> {
  const res = await service.call(path, { ...init, headers: { "content-type": "application/json", ...init?.headers }, signal: AbortSignal.timeout(30_000) }).catch((e: unknown) => {
    throw new Error(say("unreachable", { origin: service.origin, value: e instanceof Error ? e.message : String(e) }));
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : say("answered", { status: res.status }));
  return data;
}

const folderOf = (s: CodeSession) => s.projectId.replace(/^local:/, "");

/** Publishes (or updates) the session's link; returns its address. */
export async function shareSession(service: AccountService, s: CodeSession, diffs: boolean): Promise<string> {
  const shared = await serviceJson<{ link: string | null }>(service, "/api/shared-sessions", { method: "POST", body: JSON.stringify(shareBody(s, { root: folderOf(s), diffs })) });
  if (!shared.link) throw new Error(say("noLink"));
  return `${service.origin}/share/${shared.link}`;
}

/** Ends the session's link; false when it had none. */
export async function unshareSession(service: AccountService, s: CodeSession): Promise<boolean> {
  const { items } = await serviceJson<{ items: { id: string }[] }>(service, `/api/shared-sessions?source=${encodeURIComponent(s.id)}`);
  if (!items.length) return false;
  await serviceJson(service, `/api/shared-sessions/${encodeURIComponent(items[0].id)}`, { method: "DELETE" });
  return true;
}

/** `/share [--diffs]` and `/share off` inside a run, on the session being worked in: what to show. */
export async function shareCommand(service: AccountService | null, s: CodeSession | undefined, args: string): Promise<Line[]> {
  const words = args.trim().split(/\s+/).filter(Boolean);
  const off = words.length === 1 && (words[0] === "off" || words[0] === "stop");
  const diffs = words.length === 1 && words[0] === "--diffs";
  if (words.length && !off && !diffs) return [[{ text: say("usage"), style: "error" }]];
  if (!service) return [[{ text: say("needsLogin"), style: "error" }]];
  if (!s || !s.items.length) return [[{ text: say("empty"), style: "error" }]];
  try {
    if (off) return [[{ text: (await unshareSession(service, s)) ? say("unshared", { title: s.title }) : say("notShared", { title: s.title }), style: "muted" }]];
    const link = await shareSession(service, s, diffs);
    return [
      [{ text: link, style: "accent" }],
      [],
      [{ text: diffs ? say("sharedWithDiffs", { title: s.title }) : say("shared", { title: s.title }), style: "muted" }],
      [{ text: say("hint"), style: "faint" }],
    ];
  } catch (e) {
    return [[{ text: e instanceof Error ? e.message : String(e), style: "error" }]];
  }
}
