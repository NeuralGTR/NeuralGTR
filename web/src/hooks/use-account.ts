"use client";

import { useCallback, useEffect, useState } from "react";

import { api } from "@/lib/accounts/client";
import { clearSyncedLocalData } from "@/lib/sync/client";
import type { SessionInfo } from "@/lib/accounts/types";

/** Who is signed in (null while loading), from /api/auth/session. */
export function useAccount() {
  const [info, setInfo] = useState<SessionInfo | null>(null);

  const refresh = useCallback(async () => {
    try {
      setInfo(await api<SessionInfo>("/api/auth/session"));
    } catch {
      // Server unreachable: behave as if accounts were off rather than block the chat.
      setInfo({ mode: "off", user: null, signup: "closed", announcement: "", signupPromptEvery: 0 });
    }
  }, []);

  useEffect(() => {
    // Fetching on mount is the point of this hook; the state update comes after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    clearSyncedLocalData();
    window.location.replace("/");
  }, []);

  return { info, refresh, signOut };
}
