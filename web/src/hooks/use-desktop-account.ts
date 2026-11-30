"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { desktopBridge, desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";

/**
 * NeuralGTR Desktop's sign-in to a NeuralGTR service (docs/product/desktop.md#signing-in), as the main process shows it
 * (desktop/src/account-rules.ts `AccountView`; the machine runs there, this only reflects it). Null in a browser.
 */
export type DesktopAccount = (
  | { status: "signed-out"; server: string; error: string | null }
  /** The browser is open on the service; the app is waiting for the person to approve there. */
  | { status: "waiting"; server: string }
  | { status: "signed-in"; server: string; user: { id: string; email: string; name: string } }
) & { keychain?: boolean; features?: Record<AccountFeature, boolean> };

/**
 * What the app sends to the service while signed in, each with a switch in Settings → Your data (desktop/src/account-rules.ts
 * ACCOUNT_FEATURES, which the main process enforces; docs/product/desktop.md#what-goes-through-your-account).
 */
export const ACCOUNT_FEATURES = ["providers", "sync", "schedules", "sharing"] as const;
export type AccountFeature = (typeof ACCOUNT_FEATURES)[number];

/** Whether a signed-in desktop app has turned this off; false in a browser, where there is no such switch. */
export const featureOff = (account: DesktopAccount | null, f: AccountFeature) => account?.status === "signed-in" && account.features?.[f] === false;

export function useDesktopAccount() {
  const [account, setAccount] = useState<DesktopAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signedIn = useRef<boolean | null>(null);

  const show = useCallback((a: DesktopAccount) => {
    setAccount(a);
    // Signing in or out changes who the session, sync and schedules belong to: start the page fresh.
    const now = a.status === "signed-in";
    if (signedIn.current !== null && signedIn.current !== now) window.location.reload();
    signedIn.current = now;
  }, []);

  useEffect(() => {
    if (!desktopBridge()) return;
    let live = true;
    desktopCall<DesktopAccount>("account:status")
      .then((a) => live && show(a))
      .catch(() => undefined);
    const off = onDesktopEvent("account:changed", (a) => show(a as DesktopAccount));
    return () => {
      live = false;
      off();
    };
  }, [show]);

  const call = useCallback(
    async (channel: string, arg?: unknown) => {
      setError(null);
      try {
        show(await desktopCall<DesktopAccount>(channel, arg));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [show],
  );

  return {
    account,
    error,
    /** Opens the browser to sign in; no address uses the one the app has. */
    signIn: (server?: string) => call("account:sign-in", server ? { server } : {}),
    reopen: () => call("account:reopen"),
    cancel: () => call("account:cancel"),
    setFeature: (feature: AccountFeature, on: boolean) => call("account:set-feature", { feature, on }),
  };
}
