/**
 * A Code session's read-only link, for the native app (commands.ts; docs/product/sharing.md#code-session-links): what the
 * web app's Share link dialog asks the account's service, with the session stripped the same way. Here rather than beside
 * the agent since only this thread reaches the account.
 */

import type { HostView } from "@/lib/agent/protocol";
import { shareSession } from "@/lib/agent/session-share";
import { codeCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import { translator } from "@/lib/i18n/core";
import { codeShareApi, shareUrl } from "@/lib/sharing/client";
import type { SharedCodeSession } from "@/lib/sharing/types";

import type { Command, Reach } from "./commands";
import { bool, text, type Fields } from "./fields";
import type { SessionLinkView } from "./protocol";

const TIMEOUT_MS = 30_000;

/** A request that hangs ends as a failure, so the dialog never stays busy. */
async function answered<T>(asked: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(translator("share")("codeShare.failed"))), TIMEOUT_MS);
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

const view = (s: SharedCodeSession | null, { now }: Reach): SessionLinkView | null =>
  s && {
    id: s.id,
    // Links others open point at the service, never at this computer.
    url: s.link ? shareUrl(s.link, now().features.app?.server) : null,
    diffs: s.diffs,
    sessionUpdatedAt: s.sessionUpdatedAt,
    removed: s.status === "removed" ? s.removedReason || "none" : null,
  };

const id = (a: Fields, name = "id") => text(a[name], name, 200);

/** Each answers with the session's link as it is then, null without one. `link` is the link's own id. */
export const sessionLinkCommands: Record<string, Command> = {
  "session-link": async (a, r) => view(await answered(codeShareApi.find(id(a))), r),
  /** Makes the link, or sends the session as it is now to the one it has. `diffs`: the changed lines go too. */
  "session-link.share": async (a, r) => {
    const source = id(a);
    const diffs = bool(a.diffs, "diffs");
    const [{ sessions }, projects] = await Promise.all([codeCall<HostView>("agent:snapshot", {}), codeCall<CodeProject[]>("code:projects", {})]);
    if (!Object.hasOwn(sessions, source)) throw new Error("There is no such session.");
    const session = sessions[source];
    // The project's folder and its worktree's.
    const roots = projects.filter((p) => p.id === session.projectId || p.id === session.workProjectId).map((p) => p.root);
    return view(await answered(codeShareApi.share(source, shareSession(session, { roots, diffs }))), r);
  },
  "session-link.new": async (a, r) => view(await answered(codeShareApi.newLink(id(a, "link"))), r),
  "session-link.delete": async (a) => {
    await answered(codeShareApi.remove(id(a, "link")));
    return null;
  },
};
