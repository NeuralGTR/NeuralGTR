"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";

import { usePhone } from "@/hooks/use-phone";
import { attachRemoteHost } from "@/lib/agent/sessions";
import { setRemoteBridge } from "@/lib/desktop/desktop-bridge";
import { remoteBridge } from "@/lib/pairing/remote-bridge";
import {
  attachedTo,
  startRemote,
  transition,
  type RemoteEffect,
  type RemoteEvent,
  type RemoteState,
} from "@/lib/pairing/remote-machine";

import { ServeCode, useServed } from "./serve-code";
import { YourComputers } from "./your-computers";

const CHECK_MS = 15_000;
/** Set once "Code Remotely" was chosen in this browser: Code then opens on the remote view, not the page about Code. */
const CHOSEN_KEY = "neuralgtr.code.remote";

const readChosen = () => {
  try {
    return window.localStorage.getItem(CHOSEN_KEY) === "1";
  } catch {
    return false;
  }
};
const saveChosen = (on: boolean) => {
  try {
    if (on) window.localStorage.setItem(CHOSEN_KEY, "1");
    else window.localStorage.removeItem(CHOSEN_KEY);
  } catch {
    // Storage blocked: the choice lasts for this visit only.
  }
};

interface RemoteCodeProps {
  workspace: ReactNode;
  frame: (content: ReactNode) => ReactNode;
  page: (action: ReactNode) => ReactNode;
  synced?: (pairByLink: () => void, connecting: string | null) => ReactNode;
}

type Machine = { state: RemoteState; effects: RemoteEffect[] };
const reduce = (m: Machine, ev: RemoteEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

/**
 * Works in a paired computer's Code from this browser (docs/product/remote.md): connects with the pairing this
 * browser keeps (lib/pairing/phone-store.ts; made from a link the computer showed or from a computer listed in the
 * account, components/code/your-computers.tsx), checks it has full access, and switches Code's calls and sessions
 * over to that computer, so the Code view shows the same workspace as the desktop app. It stays mounted while the workspace shows, since it holds the connection: `workspace` once ready, else
 * `frame` around a status card. While this browser isn't paired it shows `page` (the page about Code) with a Code
 * Remotely button; once chosen, this browser goes straight to how to pair, without the page.
 *
 * `synced`: the browser is signed in, so instead of the page and the waiting card it shows the account's synced Code
 * sessions (components/code/synced-code.tsx), whose computers say whether they're on; pairing by link stays a click away.
 */
function PairedCode({ workspace, frame, page, synced }: RemoteCodeProps) {
  const t = useTranslations("code.remoteCode");
  const phone = usePhone();
  // It mounts only in the browser (after /api/remote answers), so storage can be read here.
  const [chosen, setChosen] = useState(readChosen);
  const choose = (on: boolean) => {
    saveChosen(on);
    setChosen(on);
  };
  // Signed in: pairing by link is chosen for this visit only; the synced sessions are where Code opens.
  const [byLink, setByLink] = useState(false);
  const [m, dispatch] = useReducer(reduce, {
    state: startRemote(),
    effects: [],
  });
  const done = useRef(new Set<RemoteEffect>());

  // The connection's phases as the machine's events: a drop keeps the workspace, a lost pairing ends it.
  const ps0 = phone.state;
  const link = ps0.status === "live" ? ps0.attempt : null;
  const phase = link !== null ? "live" : ps0.status === "waiting" || ps0.status === "joining" || ps0.status === "checking" ? "lost" : "gone";
  useEffect(() => dispatch(link !== null ? { type: "live", link } : { type: phase === "lost" ? "lost" : "gone" }), [link, phase]);

  useEffect(() => {
    for (const e of m.effects) {
      if (done.current.has(e)) continue;
      done.current.add(e);
      if (e.type === "check") {
        const client = phone.client();
        if (!client) {
          dispatch({
            type: "check-failed",
            attempt: e.attempt,
            error: t("notConnected"),
          });
          continue;
        }
        const timeout = new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(t("noAnswer"))),
            CHECK_MS,
          ),
        );
        void Promise.race([
          client.call<{ platform: string }>("code:info"),
          timeout,
        ]).then(
          (info) =>
            dispatch({
              type: "checked",
              attempt: e.attempt,
              platform: info.platform,
            }),
          (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            dispatch(
              msg === "This client can't do that."
                ? { type: "refused", attempt: e.attempt }
                : { type: "check-failed", attempt: e.attempt, error: msg },
            );
          },
        );
      }
    }
  }, [m.effects, phone, t]);

  // The workspace works through the computer for as long as the machine says it's attached. Leaving the Code view
  // (unmounted, or hidden by its <Activity>) goes back to this page's own host, and showing it again attaches again:
  // a one-time attach left a shown workspace whose turns ran in the page, where every tool failed.
  const on = attachedTo(m.state);
  const onLink = on?.link ?? null;
  const onPlatform = on?.platform ?? null;
  const clientOf = phone.client;
  useEffect(() => {
    if (onLink === null || onPlatform === null) return;
    const client = clientOf();
    if (!client) return;
    setRemoteBridge(remoteBridge(client, onPlatform));
    const detach = attachRemoteHost(client);
    return () => {
      detach();
      setRemoteBridge(null);
    };
  }, [onLink, onPlatform, clientOf]);

  const s = m.state;
  if (s.status === "ready") return <>{workspace}</>;
  // The connection dropped: the workspace stays as it was (open session, drafts) while it comes back.
  if (s.status === "reconnecting")
    return (
      <>
        {workspace}
        <p role="status" className="pointer-events-none absolute top-3 left-1/2 z-40 -translate-x-1/2 rounded-full border border-border bg-background px-3 py-1.5 text-xs text-muted shadow-pop">
          {t("state.reconnecting")}
        </p>
      </>
    );
  const ps = phone.state;
  if (synced) {
    // Paired by link, or the paired computer is off: the sessions show, each computer saying whether it's on. The
    // computer this browser is paired with says it's connecting instead of offering a pairing it would ask about again.
    const unpaired = ps.status === "insecure" || ps.status === "unpaired";
    if (unpaired && byLink) return <>{frame(<ConnectCard insecure={ps.status === "insecure"} onBack={() => setByLink(false)} />)}</>;
    if (unpaired || s.status === "off" || s.status === "checking") return <>{synced(() => setByLink(true), unpaired ? null : phone.pairedComputer)}</>;
  }
  const remoteButton = (
    <button
      type="button"
      onClick={() => choose(true)}
      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-border px-6 text-sm font-medium hover:bg-hover sm:w-auto"
    >
      {t("codeRemotely")}
    </button>
  );
  if (ps.status === "checking")
    return <>{frame(chosen ? null : page(remoteButton))}</>;
  if (ps.status === "insecure" || ps.status === "unpaired")
    return (
      <>
        {frame(
          chosen ? (
            <ConnectCard
              insecure={ps.status === "insecure"}
              onBack={() => choose(false)}
            />
          ) : (
            page(remoteButton)
          ),
        )}
      </>
    );

  let title = t("state.connecting");
  let body = t("state.connectingBody");
  if (ps.status === "waiting") {
    title = t("state.waiting");
    body = t("state.waitingBody");
  } else if (s.status === "limited") {
    title = t("state.limited");
    body = t("state.limitedBody");
  } else if (s.status === "failed") {
    title = t("state.failed");
    body = s.error;
  }
  return frame(
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 px-4 py-10">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="text-sm leading-6 text-muted">{body}</p>
      <div className="flex flex-wrap gap-2 pt-2">
        {s.status === "failed" && (
          <button
            type="button"
            onClick={() => dispatch({ type: "retry" })}
            className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover"
          >
            {t("tryAgain")}
          </button>
        )}
        {s.status === "limited" && (
          <a
            href="/pair"
            className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover"
          >
            {t("openTheFollowView")}
          </a>
        )}
        <button
          type="button"
          onClick={phone.forget}
          className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover hover:text-foreground"
        >
          {t("unpairThisBrowser")}
        </button>
      </div>
    </div>,
  );
}

/**
 * Code in this browser on another computer: the one that serves this page (`ngtr serve`, components/code/serve-code.tsx),
 * or a paired one through this site's relay.
 */
export function RemoteCode(props: RemoteCodeProps) {
  const served = useServed();
  if (served === null) return props.frame(null);
  return served ? <ServeCode workspace={props.workspace} frame={props.frame} /> : <PairedCode {...props} />;
}

/** How to reach a computer's Code from here, once Code Remotely was chosen and this browser isn't paired yet. */
function ConnectCard({
  insecure,
  onBack,
}: {
  insecure: boolean;
  onBack: () => void;
}) {
  const t = useTranslations("code.remoteCode");
  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-3 px-4 py-10">
      <h1 className="text-xl font-semibold tracking-tight">
        {t("codeOnYourComputer")}
      </h1>
      {insecure ? (
        <p className="text-sm leading-6 text-muted">
          {t("connectingToYourComputer")}
        </p>
      ) : (
        <>
          <h2 className="pt-2 text-sm font-medium">{t("yourComputers")}</h2>
          <YourComputers />
          <h2 className="pt-4 text-sm font-medium">{t("orPairWithA")}</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-muted">
            <li>
              {t.rich("onYourComputerOpen", { strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })}
            </li>
            <li>
              {t.rich("chooseFullControlAnd", { strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })}
            </li>
            <li>
              {t("openTheLinkIt")}
            </li>
          </ol>
        </>
      )}
      <div className="pt-2">
        <button
          type="button"
          onClick={onBack}
          className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover hover:text-foreground"
        >
          {t("aboutNeuralgtrCode")}
        </button>
      </div>
    </div>
  );
}
