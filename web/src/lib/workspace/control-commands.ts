/** What is decided for this computer, for the native app's Settings: what is allowed without asking, and an organization's policy. */

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { policyLines } from "@/lib/desktop/policy-lines";
import { rememberedItems, type Remembered } from "@/lib/desktop/remembered";
import { readPolicy, type ManagedPolicy } from "@/lib/managed-policy";

import type { Command } from "./commands";
import { object, oneOf, text } from "./fields";
import type { PolicyView, RememberedView } from "./protocol";

const views = (list: Remembered): RememberedView[] => rememberedItems(list);

/** The organization's policy as its file has it now. */
export async function managedPolicy(): Promise<{ policy: ManagedPolicy | null; path: string }> {
  const r = await desktopCall<{ policy: unknown; path: string }>("code:managed-policy");
  return { policy: readPolicy(r.policy), path: r.path };
}

export const controlCommands: Record<string, Command> = {
  approvals: async () => views(await desktopCall<Remembered>("approvals:list")),
  /** Asked again from now on. The main process checks the value. */
  "approvals.forget": async (a) => {
    const kind = oneOf(a.kind, ["folders", "tools", "commands", "files"] as const, "kind");
    const value = kind === "commands" ? object(a.value, "value") : text(a.value, "value", 100_000);
    return views(await desktopCall<Remembered>("approvals:forget", { kind, value }));
  },
  /** Null without one. The file is read again each time. */
  policy: async (): Promise<PolicyView | null> => {
    const { policy, path } = await managedPolicy();
    return policy && { path, lines: policyLines(policy), unreadable: !!policy.error };
  },
};
