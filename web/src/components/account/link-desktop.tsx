"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useReducer } from "react";

import { ApiError, api } from "@/lib/accounts/client";
import { startLink, transition, type LinkInfo } from "@/lib/accounts/link-machine";
import { MonitorIcon } from "@/components/ui/icons";

import { Button, Notice } from "./ui";

/**
 * /link?code=XXXX-XXXX: the browser half of signing NeuralGTR Desktop in (docs/product/desktop.md#signing-in). The app
 * opened this page and shows the same code; approving signs the app in to this account.
 */
export function LinkDesktop() {
  const code = useSearchParams().get("code") ?? "";
  const [state, dispatch] = useReducer(transition, undefined, startLink);

  useEffect(() => {
    let live = true;
    api<LinkInfo>(`/api/auth/device/approve?code=${encodeURIComponent(code)}`).then(
      (info) => live && dispatch({ type: "loaded", attempt: 1, info }),
      (e: unknown) =>
        live &&
        dispatch({
          type: "load-failed",
          attempt: 1,
          error: e instanceof Error ? e.message : String(e),
          signIn: e instanceof ApiError && e.status === 401,
        }),
    );
    return () => {
      live = false;
    };
  }, [code]);

  useEffect(() => {
    if (state.status === "sign-in") window.location.replace(`/login?next=${encodeURIComponent(`/link?code=${code}`)}`);
  }, [state.status, code]);

  const decide = async (approve: boolean) => {
    if (state.status !== "ask") return;
    dispatch({ type: "decide", approve });
    try {
      await api("/api/auth/device/approve", { body: { code: state.info.code, approve } });
      dispatch({ type: "decided" });
    } catch (e) {
      dispatch({ type: "decide-failed", error: e instanceof Error ? e.message : String(e), gone: e instanceof ApiError && e.status === 404 });
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl border border-border p-6">
        <span className="flex size-11 items-center justify-center rounded-xl bg-surface">
          <MonitorIcon size={22} />
        </span>
        {(state.status === "loading" || state.status === "sign-in") && <p className="text-sm text-muted">Loading…</p>}
        {(state.status === "ask" || state.status === "deciding") && (
          <>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">Sign in to NeuralGTR Desktop?</h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                <strong className="text-foreground">{state.info.name}</strong> asked to sign in to your account. It will sync your chats, projects,
                memories and settings with it.
              </p>
            </div>
            <div className="rounded-xl bg-surface p-4 text-center">
              <p className="text-xs text-muted">Check that the app shows this code</p>
              <p className="mt-1 font-mono text-2xl tracking-[0.2em]">{state.info.code}</p>
            </div>
            <p className="text-sm leading-6 text-muted">Only approve if you started this yourself, just now, on your own computer.</p>
            {state.status === "ask" && <Notice>{state.error}</Notice>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button className="min-h-11" disabled={state.status === "deciding"} onClick={() => void decide(false)}>
                Don&apos;t allow
              </Button>
              <Button variant="primary" className="min-h-11" busy={state.status === "deciding" && state.approve} disabled={state.status === "deciding"} onClick={() => void decide(true)}>
                Sign in the app
              </Button>
            </div>
          </>
        )}
        {state.status === "done" && (
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{state.approved ? "The app is signed in" : "Not signed in"}</h1>
            <p className="mt-2 text-sm leading-6 text-muted">
              {state.approved ? `Go back to ${state.name}. You can close this page.` : "The app wasn't signed in. You can close this page."}
            </p>
          </div>
        )}
        {state.status === "failed" && (
          <div className="flex flex-col gap-4">
            <h1 className="text-xl font-semibold tracking-tight">Couldn&apos;t sign the app in</h1>
            <Notice>{state.error}</Notice>
            <Link href="/" className="text-sm text-muted underline underline-offset-4">
              Back to NeuralGTR
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
