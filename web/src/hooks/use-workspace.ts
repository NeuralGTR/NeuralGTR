"use client";

import { useEffect, useMemo } from "react";

import { useAccount } from "@/hooks/use-account";
import { useAccountFeatures } from "@/hooks/use-account-features";
import { useChat } from "@/hooks/use-chat";
import { analyticsBlocked, setAnalyticsChoice } from "@/lib/analytics/client";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";

/**
 * Chats, settings and the account they belong to: everything the app keeps, without a view. The page (chat-app.tsx) and
 * the native app's host (lib/workspace/headless.ts, docs/product/desktop-core.md#chats-settings-and-accounts) both run it.
 */
export function useWorkspace() {
  const bridge = useDesktopBridge();
  const account = useAccount();
  // Each can be turned off for this app or browser (Settings → Your data).
  const features = useAccountFeatures(account.info, account.refresh);
  const sharingOn = !!account.info && account.info.mode !== "off" && !features.off("sharing");
  const user = account.info?.user ?? null;
  const me = useMemo(() => (user ? { id: user.id, name: user.name || user.email.split("@")[0] } : null), [user]);
  // Projects shared with other accounts (docs/product/sharing.md#shared-projects), where the account server offers them.
  const sharedProjectsOn = sharingOn && account.info?.sharedProjects === true;
  const chat = useChat(me, { sharedProjects: sharedProjectsOn, off: features.off });
  // Analytics turned off on another device (the synced setting) turns them off in this browser too, never on.
  useEffect(() => {
    if (chat.settings.analytics === false && !analyticsBlocked()) void setAnalyticsChoice(false);
  }, [chat.settings.analytics]);
  // The desktop app signed in with sync on: this computer's Code sessions go to the account (docs/product/sync.md#code-sessions).
  const syncCode = bridge && !!me && !features.off("sync");
  useEffect(() => {
    if (!syncCode) return;
    let stop: (() => void) | null = null;
    let left = false;
    void import("@/lib/agent/session-sync").then((m) => {
      if (!left) stop = m.syncOwnCodeSessions();
    });
    return () => {
      left = true;
      stop?.();
    };
  }, [syncCode]);
  return { account, features, user, me, sharingOn, sharedProjectsOn, chat };
}

export type Workspace = ReturnType<typeof useWorkspace>;

/** Deletes a chat. A shared one: its owner deletes it for everyone, a member leaves it. */
export async function removeChat(chat: Workspace["chat"], id: string): Promise<void> {
  const c = chat.conversations.find((x) => x.id === id);
  if (c?.shared && c.shared.role !== "owner") return chat.sync.leave(id);
  if (c?.shared) await chat.sync.stopSharing(id);
  chat.deleteChat(id);
}
