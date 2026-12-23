/**
 * Connecting to a computer, and the account's computers that offer their models: what the page's hooks
 * (hooks/use-anywhere.ts) and the native app's chats (lib/workspace/computers.ts) share.
 */

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { anywhereModels } from "@/lib/models/anywhere";

import { joinComputer, readLink } from "./anywhere-client";
import type { JoinEffect, JoinEvent } from "./anywhere-join-machine";
import type { ListedComputer } from "./computers";

/** Does what the machine asked for, and tells it how that goes. */
export function runJoin({ attempt, target }: JoinEffect, dispatch: (ev: JoinEvent) => void): void {
  const onCode = (code: string) => dispatch({ type: "code", attempt, code });
  const joined = "link" in target ? Promise.resolve().then(() => readLink(target.link)).then((l) => joinComputer(l.offer, null, onCode, l.site)) : joinComputer(target.offer, target.account, onCode);
  joined.then(
    (c) => dispatch({ type: "connected", attempt, name: c.name, models: c.models.length, first: anywhereModels([c])[0]?.id ?? null, guest: !!c.guest }),
    (err: unknown) => dispatch({ type: "failed", attempt, error: err instanceof Error ? err.message : String(err) }),
  );
}

/** The account's other computers with Local Anywhere on; none when signed out. The app's own computer is left out. */
export async function sharingComputers(): Promise<ListedComputer[]> {
  const list = fetch("/api/account/computers", { cache: "no-store", signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.json() : null), () => null) as Promise<{ computers?: ListedComputer[] } | null>;
  const self = desktopBridge() ? desktopCall<{ computer?: string }>("account:status").then((a) => a.computer ?? null, () => null) : null;
  const [v, own] = await Promise.all([list, self]);
  return (v?.computers ?? []).filter((c) => c.models && c.id !== own);
}
