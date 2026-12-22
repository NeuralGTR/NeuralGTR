"use client";

import { useEffect, useState } from "react";

import { SERVE_SESSION, type RemoteOffer, type ServeSession } from "@/lib/pairing/serve-protocol";
import { readServeToken } from "@/lib/pairing/serve-token";

export interface RemoteCodeOffer {
  /** This site offers another computer's Code in the browser (app/api/remote: where the relay runs, or `ngtr serve`). */
  on: boolean;
  /** Set when the page is `ngtr serve`'s own (docs/product/remote.md#a-server-ngtr-serve); the name is null until the computer has given it. */
  served: { name: string | null } | null;
}

const NOTHING: RemoteCodeOffer = { on: false, served: null };

export function useRemoteOffer(desktop: boolean): RemoteCodeOffer {
  const [offer, setOffer] = useState(NOTHING);
  useEffect(() => {
    if (desktop) return;
    const stop = new AbortController();
    const ask = async () => {
      const res = await fetch("/api/remote", { cache: "no-store", signal: stop.signal });
      const v = res.ok ? ((await res.json()) as Partial<RemoteOffer>) : null;
      if (stop.signal.aborted || v?.on !== true) return;
      setOffer({ on: true, served: v.serve === true ? { name: null } : null });
      const token = v.serve === true ? readServeToken() : null;
      if (!token) return;
      const session = await fetch(SERVE_SESSION, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: stop.signal });
      const s = session.ok ? ((await session.json()) as Partial<ServeSession>) : null;
      if (!stop.signal.aborted && typeof s?.name === "string" && s.name) setOffer({ on: true, served: { name: s.name } });
    };
    // Not answered: the page stays as it is, and Code itself says when the computer can't be reached (serve-code.tsx).
    void ask().catch(() => undefined);
    return () => stop.abort();
  }, [desktop]);
  return offer;
}
