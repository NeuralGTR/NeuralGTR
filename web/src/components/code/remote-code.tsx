"use client";

import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";

import { usePhone } from "@/hooks/use-phone";
import { attachRemoteHost } from "@/lib/agent/sessions";
import { setRemoteBridge } from "@/lib/desktop/desktop-bridge";
import { remoteBridge } from "@/lib/pairing/remote-bridge";
import {
  startRemote,
  transition,
  type RemoteEffect,
  type RemoteEvent,
  type RemoteState,
} from "@/lib/pairing/remote-machine";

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
 */
export function RemoteCode({
  workspace,
  frame,
  page,
}: {
  workspace: ReactNode;
  frame: (content: ReactNode) => ReactNode;
  page: (action: ReactNode) => ReactNode;
}) {
  const phone = usePhone();
  // RemoteCode mounts only in the browser (after /api/remote answers), so storage can be read here.
  const [chosen, setChosen] = useState(readChosen);
  const choose = (on: boolean) => {
    saveChosen(on);
    setChosen(on);
  };
  const [m, dispatch] = useReducer(reduce, {
    state: startRemote(),
    effects: [],
  });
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
          dispatch({
            type: "check-failed",
            attempt: e.attempt,
            error: "Not connected to your computer.",
          });
          continue;
        }
        const timeout = new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error("Your computer didn't answer.")),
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
  const remoteButton = (
    <button
      type="button"
      onClick={() => choose(true)}
      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-border px-6 text-sm font-medium hover:bg-hover sm:w-auto"
    >
      Code Remotely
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

  let title = "Connecting to your computer…";
  let body =
    "NeuralGTR Desktop needs to be open on it. Your sessions show here once it answers.";
  if (ps.status === "waiting") {
    title = "Waiting for your computer";
    body =
      "Open NeuralGTR Desktop on the computer you paired. If it's asleep, wake it.";
  } else if (s.status === "limited") {
    title = "This browser can only follow Code";
    body =
      "Your computer paired it to watch or steer. To work in Code from here, choose Full control for it in NeuralGTR Desktop: Settings → Code → Phones and browsers.";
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
          <button
            type="button"
            onClick={() => dispatch({ type: "retry" })}
            className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover"
          >
            Try again
          </button>
        )}
        {s.status === "limited" && (
          <a
            href="/pair"
            className="rounded-full border border-border px-4 py-2 text-sm hover:bg-hover"
          >
            Open the follow view
          </a>
        )}
        <button
          type="button"
          onClick={phone.forget}
          className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover hover:text-foreground"
        >
          Unpair this browser
        </button>
      </div>
    </div>,
  );
}

/** How to reach a computer's Code from here, once Code Remotely was chosen and this browser isn't paired yet. */
function ConnectCard({
  insecure,
  onBack,
}: {
  insecure: boolean;
  onBack: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-3 px-4 py-10">
      <h1 className="text-xl font-semibold tracking-tight">
        Code on your computer, from here
      </h1>
      {insecure ? (
        <p className="text-sm leading-6 text-muted">
          Connecting to your computer needs this page over HTTPS.
        </p>
      ) : (
        <>
          <h2 className="pt-2 text-sm font-medium">Your computers</h2>
          <YourComputers />
          <h2 className="pt-4 text-sm font-medium">Or pair with a code</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-muted">
            <li>
              On your computer, open NeuralGTR Desktop:{" "}
              <strong className="font-medium text-foreground">
                Settings → Code → Phones and browsers
              </strong>
              .
            </li>
            <li>
              Choose{" "}
              <strong className="font-medium text-foreground">
                Full control
              </strong>{" "}
              and{" "}
              <strong className="font-medium text-foreground">
                Pair a device
              </strong>
              .
            </li>
            <li>
              Open the link it shows in this browser (or scan the QR code). Your
              projects and sessions then show here.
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
          About NeuralGTR Code
        </button>
      </div>
    </div>
  );
}
