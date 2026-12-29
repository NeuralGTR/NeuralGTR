"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { LogoLockup } from "@/components/ui/icons";
import { useAnywhereJoin } from "@/hooks/use-anywhere";
import { pickOnOpen } from "@/lib/models/picked";
import { offerFromFragment, type PairingOffer } from "@/lib/pairing/channel";

/** The scanned link's offer, read once per page load and taken out of the address bar and the history. */
let offer: PairingOffer | null | undefined;
function takeOffer(): PairingOffer | null {
  if (offer === undefined) {
    offer = offerFromFragment(window.location.hash);
    if (window.location.hash) history.replaceState(null, "", window.location.pathname);
  }
  return offer;
}

/** Connecting this browser to a computer's local models from its code (docs/product/local-anywhere.md#on-the-other-device). */
export function AnywherePage() {
  const t = useTranslations("anywhere.page");
  const { state, join } = useAnywhereJoin();
  const [noLink, setNoLink] = useState(false);

  useEffect(() => {
    const o = takeOffer();
    if (o) join({ offer: o, account: null });
    else queueMicrotask(() => setNoLink(true));
    // A code scanned while this page is open only changes the hash: start over with it.
    const rescan = () => offerFromFragment(window.location.hash) && window.location.reload();
    window.addEventListener("hashchange", rescan);
    return () => window.removeEventListener("hashchange", rescan);
  }, [join]);

  const first = state.status === "connected" ? state.first : null;
  return (
    <div className="flex min-h-dvh flex-col bg-background px-6 pb-10 text-foreground">
      <header className="flex h-14 items-center">
        <LogoLockup height={20} />
      </header>
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4" aria-live="polite">
        {state.status === "connected" ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("connected", { name: state.name })}</h1>
            <p className="text-[15px] leading-6 text-muted">{t("ready", { count: state.models })}</p>
            {state.guest && <p className="text-[15px] leading-6 text-muted">{t("guestNote")}</p>}
            <a href="/app" onClick={() => first && pickOnOpen(first)} className="mt-2 flex min-h-12 items-center justify-center rounded-full bg-foreground px-6 font-medium text-background">
              {t("start")}
            </a>
          </>
        ) : state.status === "failed" ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("failed")}</h1>
            <p className="text-[15px] leading-6 text-muted">{state.error}</p>
          </>
        ) : (
          <p className={`text-[15px] leading-6 text-muted ${noLink ? "" : "shimmer-text"}`}>{noLink && state.status === "idle" ? t("noLink") : t("connecting")}</p>
        )}
      </main>
    </div>
  );
}
