"use client";

import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/accounts/client";
import { noteAccountExtension } from "@/lib/browser/client";
import { clearSyncedLocalData } from "@/lib/sync/client";
import type { SessionInfo } from "@/lib/accounts/types";

/**
 * Who is signed in (null while loading), from /api/auth/session, and why that check failed, if it did (`error`): in
 * NeuralGTR Desktop a failed check while the app is signed in means the service is down, not that the person is signed out.
 */
export function useAccount() {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    let s: SessionInfo;
    try {
      s = await api<SessionInfo>("/api/auth/session");
    } catch (e) {
      // Server unreachable: behave as if accounts were off rather than block the chat.
      setError(e instanceof Error ? e.message : String(e));
      setInfo({ mode: "off", user: null, signup: "closed", announcement: "", signupPromptEvery: 0 });
      return;
    }
    // Signed out some other way than Sign out here (the session expired or was revoked, or NeuralGTR Desktop signed
    // out and reloaded first): what came from the account still has to go. Start again from the emptied storage.
    if (!s.user && clearSyncedLocalData()) return window.location.reload();
    // Chats tell a model whether the user has the browser extension elsewhere (lib/browser/tools.ts).
    noteAccountExtension(!!s.extension);
    setError(null);
    setInfo(s);
  }, []);

  useEffect(() => {
    // Fetching on mount is the point of this hook; the state update comes after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    clearSyncedLocalData();
    window.location.replace("/app");
  }, []);

  return { info, error, refresh, signOut };
}
