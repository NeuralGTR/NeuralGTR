"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";

import { attachRemoteHost } from "@/lib/agent/sessions";
import { setRemoteBridge } from "@/lib/desktop/desktop-bridge";
import { remoteBridge } from "@/lib/pairing/remote-bridge";
import { connectServe, type ServeLink } from "@/lib/pairing/serve-client";
import { served, servedBy, startServed, type ServedEffect, type ServedEvent, type ServedState } from "@/lib/pairing/serve-machine";
import type { RemoteOffer } from "@/lib/pairing/serve-protocol";
import { GATE_REMOVED, readServeToken, SERVE_GATE } from "@/lib/pairing/serve-token";

/** Whether this page is `ngtr serve`'s own (null: not known yet). */
export function useServed(): boolean | null {
  const [is, setIs] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/remote", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<RemoteOffer>) : null))
      .catch(() => null)
      .then((v) => live && setIs(v?.serve === true));
    return () => {
      live = false;
    };
  }, []);
  return is;
}

type Machine = { state: ServedState; effects: ServedEffect[] };
const reduce = (m: Machine, ev: ServedEvent): Machine => {
  const r = served(m.state, ev);
  return r.state === m.state ? m : r;
};

/**
 * Code on a computer that runs `ngtr serve`, on the page that computer serves (docs/product/remote.md#a-server-ngtr-serve):
 * the Code workspace works there as in the desktop app. A browser that isn't in yet goes to the gate
 * (components/pairing/serve-gate.tsx).
 */
export function ServeCode({ workspace, frame }: { workspace: ReactNode; frame: (content: ReactNode) => ReactNode }) {
  const t = useTranslations("code.serveCode");
  const [m, dispatch] = useReducer(reduce, { state: startServed(), effects: [] });
  const done = useRef(new Set<ServedEffect>());
  const link = useRef<ServeLink | null>(null);

  useEffect(() => dispatch({ type: "start", token: readServeToken() }), []);
  // The connection isn't closed when these effects end: that also happens while the Code view is hidden, and the page
  // closes it by going away.

  useEffect(() => {
    for (const e of m.effects) {
      if (done.current.has(e)) continue;
      done.current.add(e);
      if (e.type === "connect") {
        const { attempt } = e;
        link.current?.close();
        link.current = connectServe({
          origin: window.location.origin,
          token: e.token,
          onState: (s) => {
            if (s.status === "live" || s.status === "lost" || s.status === "refused") dispatch({ type: s.status, attempt });
          },
        });
      }
      if (e.type === "ask-platform") {
        const { attempt } = e;
        // A drop while asking: the next "live" asks again.
        void link.current?.client.call<{ platform: string }>("code:info").then(
          (info) => dispatch({ type: "platform", attempt, platform: info.platform }),
          () => undefined,
        );
      }
      if (e.type === "disconnect") {
        link.current?.close();
        link.current = null;
      }
    }
  }, [m.effects]);

  const out = m.state.status === "out" ? m.state : null;
  useEffect(() => {
    if (out) window.location.replace(`${SERVE_GATE}${out.removed ? GATE_REMOVED : ""}`);
  }, [out]);

  // Attached for as long as the machine says so, also after the Code view was hidden (as in remote-code.tsx).
  const on = servedBy(m.state);
  const attempt = on?.attempt ?? null;
  const platform = on?.platform ?? null;
  useEffect(() => {
    const client = link.current?.client;
    if (attempt === null || platform === null || !client) return;
    setRemoteBridge(remoteBridge(client, platform));
    const detach = attachRemoteHost(client);
    return () => {
      detach();
      setRemoteBridge(null);
    };
  }, [attempt, platform]);

  const s = m.state;
  if (s.status === "ready")
    return (
      <>
        {workspace}
        {s.lost && (
          <p role="status" className="pointer-events-none absolute top-3 left-1/2 z-40 -translate-x-1/2 rounded-full border border-border bg-background px-3 py-1.5 text-xs text-muted shadow-pop">
            {t("reconnecting")}
          </p>
        )}
      </>
    );
  if (s.status !== "connecting") return frame(null);
  return frame(
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 px-4 py-10" aria-live="polite">
      <h1 className={`text-xl font-semibold tracking-tight ${s.lost ? "" : "shimmer-text"}`}>{s.lost ? t("lost") : t("connecting")}</h1>
      <p className="text-sm leading-6 text-muted">{s.lost ? t("lostBody") : t("connectingBody")}</p>
      {s.lost && (
        <div className="pt-2">
          <a href={SERVE_GATE} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm hover:bg-hover">
            {t("manage")}
          </a>
        </div>
      )}
    </div>,
  );
}
