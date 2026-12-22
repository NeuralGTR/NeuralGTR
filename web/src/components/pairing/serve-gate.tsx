"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { CheckIcon, LogoLockup } from "@/components/ui/icons";
import { gate, startGate, type GateEffect, type GateEvent, type GateState, type GateWhy } from "@/lib/pairing/serve-machine";
import { SERVE_PAIR, SERVE_SESSION, type RemoteOffer, type ServeSession } from "@/lib/pairing/serve-protocol";
import { GATE_OPEN, GATE_REMOVED, keepServeToken, readServeToken } from "@/lib/pairing/serve-token";

const COMMAND = "ngtr serve code";
/** A code's letters and digits (desktop/cli/serve-access.ts), shown as XXXX-XXXX. */
const CODE_LENGTH = 8;
const CODE_SHAPE = "XXXX-XXXX";
const codeOf = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
const shown = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

type Machine = { state: GateState; effects: GateEffect[] };
const reduce = (m: Machine, ev: GateEvent): Machine => {
  const r = gate(m.state, ev);
  return r.state === m.state ? m : r;
};

/** This browser's own name for the server's list, e.g. "Firefox, Linux". */
function browserName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const system = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, system].filter(Boolean).join(", ");
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/**
 * The page `ngtr serve` opens on (docs/product/remote.md#a-server-ngtr-serve): lets this browser in with a one-time
 * code, then goes on to Code. A browser that is in sees which computer it is connected to, and can leave it.
 */
export function ServeGate() {
  const t = useTranslations("code.serveCode");
  const [m, dispatch] = useReducer(reduce, { state: startGate(), effects: [] });
  const done = useRef(new Set<GateEffect>());

  useEffect(() => {
    const start = async () => {
      // On any other site this page has nothing to do.
      const offer = (await fetch("/api/remote", { cache: "no-store" }).then((r) => r.json(), () => null)) as RemoteOffer | null;
      if (offer && offer.serve !== true) return window.location.replace("/app/code");
      const { hash } = window.location;
      const code = new URLSearchParams(hash.slice(1)).get("code");
      // The code must not stay in the address bar or the history.
      if (hash) history.replaceState(null, "", window.location.pathname);
      dispatch({ type: "start", token: readServeToken(), code, open: hash === GATE_OPEN, removed: hash === GATE_REMOVED });
    };
    void start();
    // A link opened while this page is open only changes the hash: start over with it.
    const again = () => window.location.hash && window.location.reload();
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);

  useEffect(() => {
    const run = async (e: GateEffect) => {
      if (e.type === "ask") {
        const { attempt, token } = e;
        const res = await fetch(SERVE_SESSION, { headers: bearer(token), cache: "no-store" }).catch(() => null);
        if (res?.status === 401) return dispatch({ type: "unknown", attempt });
        const session = res?.ok ? ((await res.json().catch(() => null)) as ServeSession | null) : null;
        dispatch(session ? { type: "known", attempt, token, name: session.name } : { type: "no-answer", attempt, token });
      } else if (e.type === "trade") {
        const { attempt } = e;
        const res = await fetch(SERVE_PAIR, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: e.code, name: browserName() }) }).catch(() => null);
        if (!res) return dispatch({ type: "not-traded", attempt, why: "unreachable" });
        const v = res.ok ? ((await res.json().catch(() => null)) as { token?: unknown } | null) : null;
        dispatch(typeof v?.token === "string" ? { type: "traded", attempt, token: v.token } : { type: "not-traded", attempt, why: "code" });
      } else if (e.type === "keep") {
        keepServeToken(e.token);
      } else if (e.type === "drop") {
        keepServeToken(null);
        if (e.tell) void fetch(SERVE_SESSION, { method: "DELETE", headers: bearer(e.tell) }).catch(() => undefined);
      } else {
        // The chat app's welcome is about chatting on this device; here the page is Code on another computer.
        const { WELCOME_KEY } = await import("@/components/chat/welcome-dialog");
        try {
          window.localStorage.setItem(WELCOME_KEY, "1");
        } catch {
          // Storage blocked: the welcome shows.
        }
        window.location.replace("/app/code");
      }
    };
    for (const e of m.effects) {
      if (done.current.has(e)) continue;
      done.current.add(e);
      void run(e);
    }
  }, [m.effects]);

  const s = m.state;
  return (
    <div className="flex min-h-dvh flex-col bg-background px-6 pb-10 text-foreground">
      <header className="flex h-14 items-center">
        <LogoLockup height={20} />
      </header>
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-4 pb-14" aria-live="polite">
        {s.status === "checking" || s.status === "leaving" ? (
          <p className="shimmer-text text-[15px] leading-6 text-muted">{t("connecting")}</p>
        ) : s.status === "paired" ? (
          <>
            <span className="flex size-11 items-center justify-center rounded-full bg-hover">
              <CheckIcon size={20} />
            </span>
            <h1 className="text-2xl font-semibold tracking-tight break-words">{t("connectedTo", { name: s.name })}</h1>
            <p className="text-[15px] leading-6 text-muted">{t("connectedBody")}</p>
            <Actions primary={t("openCode")} onPrimary={() => dispatch({ type: "open" })} secondary={t("forget")} onSecondary={() => dispatch({ type: "forget" })} />
          </>
        ) : s.status === "unreachable" ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("lost")}</h1>
            <p className="text-[15px] leading-6 text-muted">{t("unreachable")}</p>
            <Actions primary={t("tryAgain")} onPrimary={() => dispatch({ type: "retry" })} secondary={t("forget")} onSecondary={() => dispatch({ type: "forget" })} />
          </>
        ) : (
          <CodeForm busy={s.status === "pairing"} why={s.status === "unpaired" ? s.why : null} onCode={(code) => dispatch({ type: "pair", code })} />
        )}
      </main>
    </div>
  );
}

function Actions({ primary, onPrimary, secondary, onSecondary }: { primary: string; onPrimary: () => void; secondary: string; onSecondary: () => void }) {
  return (
    <div className="flex flex-col gap-2 pt-2">
      <button type="button" onClick={onPrimary} className="min-h-12 rounded-full bg-foreground px-6 font-medium text-background">
        {primary}
      </button>
      <button type="button" onClick={onSecondary} className="min-h-12 rounded-full px-6 text-sm text-muted hover:bg-hover hover:text-foreground">
        {secondary}
      </button>
    </div>
  );
}

function CodeForm({ busy, why, onCode }: { busy: boolean; why: GateWhy; onCode: (code: string) => void }) {
  const t = useTranslations("code.serveCode");
  const [code, setCode] = useState("");
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === CODE_LENGTH && !busy) onCode(code);
      }}
    >
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] leading-6 text-muted">{t("body")}</p>
      </div>
      <div className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-hover pr-2 pl-4">
        <code className="font-mono text-sm">{COMMAND}</code>
        <CopyButton text={COMMAND} label={t("copyCommand")} className="size-9 justify-center rounded-lg text-muted hover:text-foreground" />
      </div>
      <label className="flex flex-col gap-2 text-sm font-medium">
        {t("label")}
        <input
          value={shown(code)}
          onChange={(e) => setCode(codeOf(e.target.value))}
          autoFocus
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          disabled={busy}
          placeholder={CODE_SHAPE}
          aria-describedby={why ? "serve-code-error" : undefined}
          aria-invalid={why === "code" || undefined}
          className="h-14 w-full rounded-xl border border-border bg-background px-4 text-center font-mono text-2xl tracking-[0.18em] placeholder:text-muted/40 aria-invalid:border-danger"
        />
      </label>
      {why && (
        <p id="serve-code-error" role="alert" className="text-sm leading-6 text-danger">
          {why === "code" ? t("wrongCode") : why === "removed" ? t("removed") : t("unreachable")}
        </p>
      )}
      <button type="submit" disabled={busy || code.length !== CODE_LENGTH} className="min-h-12 rounded-full bg-foreground px-6 font-medium text-background disabled:opacity-40">
        {busy ? t("connecting") : t("connect")}
      </button>
    </form>
  );
}
