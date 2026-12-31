"use client";

import { useCallback, useState } from "react";

import { useDesktopAccount, type DesktopAccount } from "@/hooks/use-desktop-account";
import { api } from "@/lib/accounts/client";
import type { AccountFeature, AccountFeatures } from "@/lib/accounts/features";
import type { SessionInfo } from "@/lib/accounts/types";

export interface AccountFeaturesControl {
  /** NeuralGTR Desktop's own sign-in; null in a browser and until its first answer. */
  app: DesktopAccount | null;
  /** The app or browser is signed in, so the switches mean something. */
  signedIn: boolean;
  where: "app" | "browser";
  /** The service's host, shown beside the switches. */
  host: string;
  off: (f: AccountFeature) => boolean;
  set: (f: AccountFeature, on: boolean) => Promise<void>;
  busy: boolean;
  error: string | null;
}

/**
 * What goes through the account here, and its switches (lib/accounts/features.ts): NeuralGTR Desktop's, kept by its main
 * process, or this browser's, kept by the server in a cookie and read with the session. `refresh` reads the session again.
 */
export function useAccountFeatures(info: SessionInfo | null, refresh: () => Promise<void>): AccountFeaturesControl {
  const desktop = useDesktopAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const app = desktop.account;
  const signedIn = app ? app.status === "signed-in" : !!info?.user;
  // The app's can be chosen before signing in, in its setup.
  const features: AccountFeatures | undefined = app ? app.features : signedIn ? info?.features : undefined;
  const server = app?.server ?? (typeof window === "undefined" ? "" : window.location.origin);
  const { setFeature } = desktop;
  const set = useCallback(
    async (feature: AccountFeature, on: boolean) => {
      // One at a time: each change is made to the choice the last one saved.
      setBusy(true);
      setError(null);
      try {
        if (app) await setFeature(feature, on);
        else {
          await api("/api/account/features", { method: "POST", body: { feature, on } });
          await refresh();
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [app, setFeature, refresh],
  );
  return {
    app,
    signedIn,
    where: app ? "app" : "browser",
    host: URL.canParse(server) ? new URL(server).host : server,
    off: (f) => features?.[f] === false,
    set,
    busy,
    error: desktop.error ?? error,
  };
}
