"use client";

import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/accounts/client";
import { noteAccountExtension } from "@/lib/browser/client";
import { clearSyncedLocalData } from "@/lib/sync/client";
import type { SessionInfo } from "@/lib/accounts/types";

/** Who is signed in (null while loading), from /api/auth/session. */
export function useAccount() {
  const [info, setInfo] = useState<SessionInfo | null>(null);

  const refresh = useCallback(async () => {
    let s: SessionInfo;
    try {
      s = await api<SessionInfo>("/api/auth/session");
    } catch {
      // Server unreachable: behave as if accounts were off rather than block the chat.
      setInfo({ mode: "off", user: null, signup: "closed", announcement: "", signupPromptEvery: 0 });
      return;
    }
    // Signed out some other way than Sign out here (the session expired or was revoked, or NeuralGTR Desktop signed
    // out and reloaded first): what came from the account still has to go. Start again from the emptied storage.
    if (!s.user && clearSyncedLocalData()) return window.location.reload();
    // Chats tell a model whether the user has the browser extension elsewhere (lib/browser/tools.ts).
    noteAccountExtension(!!s.extension);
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

  return { info, refresh, signOut };
}
