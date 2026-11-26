"use client";

import { useEffect, useReducer, useRef, type ReactNode } from "react";

import { usePhone } from "@/hooks/use-phone";
import { attachRemoteHost } from "@/lib/agent/sessions";
import { setRemoteBridge } from "@/lib/desktop/desktop-bridge";
import { remoteBridge } from "@/lib/pairing/remote-bridge";
import { startRemote, transition, type RemoteEffect, type RemoteEvent, type RemoteState } from "@/lib/pairing/remote-machine";

const CHECK_MS = 15_000;

type Machine = { state: RemoteState; effects: RemoteEffect[] };
const reduce = (m: Machine, ev: RemoteEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

/**
 * Works in a paired computer's Code from this browser (docs/product/remote.md): connects with the pairing this
 * browser keeps (made from a link the computer showed, lib/pairing/phone-store.ts), checks it has full access, and
 * switches Code's calls and sessions over to that computer, so the Code view shows the same workspace as the desktop
 * app. It stays mounted while the workspace shows, since it holds the connection: `workspace` once ready, else
 * `frame` around a status card, or around `page` (the page about Code) when this browser isn't paired.
 */
export function RemoteCode({ workspace, frame, page }: { workspace: ReactNode; frame: (content: ReactNode) => ReactNode; page: ReactNode }) {
  const phone = usePhone();
  const [m, dispatch] = useReducer(reduce, { state: startRemote(), effects: [] });
  const detach = useRef<(() => void) | null>(null);
  const done = useRef(new Set<RemoteEffect>());

  const live = phone.state.status === "live";
  useEffect(() => dispatch({ type: live ? "live" : "lost" }), [live]);

  useEffect(() => {
    for (const e of m.effects) {
      if (done.current.has(e)) continue;
      done.current.add(e);
      if (e.type === "check") {
        const client = phone.client();
        if (!client) {
          dispatch({ type: "check-failed", attempt: e.attempt, error: "Not connected to your computer." });
          continue;
        }
        const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Your computer didn't answer.")), CHECK_MS));
        void Promise.race([client.call<{ platform: string }>("code:info"), timeout]).then(
          (info) => dispatch({ type: "checked", attempt: e.attempt, platform: info.platform }),
          (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            dispatch(msg === "This client can't do that." ? { type: "refused", attempt: e.attempt } : { type: "check-failed", attempt: e.attempt, error: msg });
          },
        );
      }
      if (e.type === "attach") {
        const client = phone.client();
        if (!client) continue;
        setRemoteBridge(remoteBridge(client, e.platform));
        detach.current = attachRemoteHost(client);
      }
      if (e.type === "detach") {
        detach.current?.();
        detach.current = null;
        setRemoteBridge(null);
      }
    }
  }, [m.effects, phone]);

  // Leaving the Code view: back to this page's own host.
  useEffect(
    () => () => {
      detach.current?.();
      detach.current = null;
      setRemoteBridge(null);
    },
    [],
  );

  const s = m.state;
  if (s.status === "ready") return <>{workspace}</>;
  const ps = phone.state;
  if (ps.status === "checking" || ps.status === "insecure" || ps.status === "unpaired") return <>{frame(page)}</>;

  let title = "Connecting to your computer…";
  let body = "NeuralGTR Desktop needs to be open on it. Your sessions show here once it answers.";
  if (ps.status === "waiting") {
    title = "Waiting for your computer";
    body = "Open NeuralGTR Desktop on the computer you paired. If it's asleep, wake it.";
  } else if (s.status === "limited") {
    title = "This browser can only follow Code";
    body = "Your computer paired it to watch or steer. To work in Code from here, choose Full control for it in NeuralGTR Desktop: Settings → Code → Phones and browsers.";
  } else if (s.status === "failed") {
    title = "Couldn't open your computer's Code";
    body = s.error;
  }
  return frame(
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-3 px-4 py-10">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="text-sm leading-6 text-muted">{body}</p>
      <div className="flex flex-wrap gap-2 pt-2">
        {s.status === "failed" && (
          <button type="button" onClick={() => dispatch({ type: "retry" })} className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
            Try again
          </button>
        )}
        {s.status === "limited" && (
          <a href="/pair" className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
            Open the follow view
          </a>
        )}
        <button type="button" onClick={phone.forget} className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover hover:text-foreground">
          Unpair this browser
        </button>
      </div>
    </div>,
  );
}
