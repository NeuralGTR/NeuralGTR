"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useReducer } from "react";

import { ApiError, api } from "@/lib/accounts/client";
import { linkParams, startLink, transition } from "@/lib/accounts/link-machine";
import type { SessionInfo } from "@/lib/accounts/types";
import { GlobeIcon, MonitorIcon } from "@/components/ui/icons";

import { Button, Notice } from "./ui";

/**
 * /link?port&state&challenge&name: the browser half of signing NeuralGTR Desktop in (docs/product/desktop.md#signing-in).
 * The app opened this page and waits on this computer; one Continue sends the browser back to it, signed in.
 * With `extension=<id>` instead of `port` it signs in the browser extension (docs/product/browser-extension.md#signing-in),
 * opened in Chrome's sign-in window; its session only chats, so the page says that rather than "sync". With
 * `client=cli` it signs in ngtr, whose session also only chats and codes.
 */
export function LinkDesktop() {
  const t = useTranslations("account.linkDesktop");
  const query = useSearchParams();
  const params = linkParams(query);
  const here = `/link?${query.toString()}`;
  const [state, dispatch] = useReducer(transition, undefined, startLink);
  const extension = !!params && "extension" in params;
  // ngtr signs in through the desktop app's loopback flow (docs/product/desktop.md#ngtr-and-your-account).
  const cli = !!params && "client" in params && params.client === "cli";

  useEffect(() => {
    if (!params) return;
    let live = true;
    api<SessionInfo>("/api/auth/session").then(
      (s) => live && dispatch({ type: "loaded", attempt: 1, email: s.user?.email ?? null, name: params.name }),
      (e: unknown) => live && dispatch({ type: "load-failed", attempt: 1, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
    // The query is fixed for the page's life; params is rebuilt from it each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state.status === "sign-in") window.location.replace(`/login?next=${encodeURIComponent(here)}`);
    // Back to the app on this computer: a loopback address the server built, never one from the query.
    if (state.status === "done") window.location.href = state.redirect;
  }, [state, here]);

  const decide = async (approve: boolean) => {
    if (state.status !== "ask" || !params) return;
    dispatch({ type: "decide", approve });
    try {
      const r = await api<{ redirect: string }>("/api/auth/device/approve", { body: { ...params, approve } });
      dispatch({ type: "decided", redirect: r.redirect });
    } catch (e) {
      dispatch({ type: "decide-failed", error: e instanceof Error ? e.message : String(e), gone: e instanceof ApiError && e.status === 400 });
    }
  };

  const otherAccount = async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.replace(`/login?next=${encodeURIComponent(here)}`);
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-border p-6">
        <span className="flex size-11 items-center justify-center rounded-xl bg-surface">
          {extension ? <GlobeIcon size={22} /> : <MonitorIcon size={22} />}
        </span>
        {!params ? (
          <div className="flex flex-col gap-3">
            <h1 className="text-xl font-semibold tracking-tight">{t("startFromTheApp")}</h1>
            <p className="text-sm leading-6 text-muted">
              {t.rich("thisPageOpensBy", { strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })}
            </p>
            <Link href="/app" className="text-sm text-muted underline underline-offset-4">
              {t("backToNeuralgtr")}
            </Link>
          </div>
        ) : (
          <>
            {(state.status === "loading" || state.status === "sign-in") && <p className="text-sm text-muted">{t("loading")}</p>}
            {(state.status === "ask" || state.status === "deciding") && (
              <>
                <div>
                  <h1 className="text-xl font-semibold tracking-tight">{extension ? t("signInToNeuralgtr") : cli ? t("signInToNgtr") : t("signInToNeuralgtr2")}</h1>
                  <p className="mt-2 text-sm leading-6 text-muted">
                    {t.rich("willSignInAs", {
                      name: state.ask.name,
                      email: state.ask.email,
                      kind: extension ? "extension" : cli ? "cli" : "desktop",
                      b: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong>,
                    })}
                  </p>
                </div>
                {state.status === "ask" && <Notice>{state.error}</Notice>}
                <div className="flex flex-col gap-2">
                  <Button variant="primary" className="min-h-11" busy={state.status === "deciding" && state.approve} disabled={state.status === "deciding"} onClick={() => void decide(true)}>
                    {t("continue")}
                  </Button>
                  <Button className="min-h-11" disabled={state.status === "deciding"} onClick={() => void decide(false)}>
                    {t("cancel")}
                  </Button>
                </div>
                <button type="button" onClick={() => void otherAccount()} className="self-center text-sm text-muted underline-offset-4 hover:text-foreground hover:underline">
                  {t("useAnotherAccount")}
                </button>
              </>
            )}
            {state.status === "done" && (
              <div>
                <h1 className="text-xl font-semibold tracking-tight">{state.approved ? t("youReSignedIn") : t("notSignedIn")}</h1>
                <p className="mt-2 text-sm leading-6 text-muted">
                  {extension
                    ? state.approved
                      ? t("isSignedInThis", { name: state.name })
                      : t("theExtensionWasnT")
                    : state.approved
                      ? t("goBackToYou", { name: state.name })
                      : t("theAppWasnT")}
                </p>
              </div>
            )}
            {state.status === "failed" && (
              <div className="flex flex-col gap-4">
                <h1 className="text-xl font-semibold tracking-tight">{extension ? t("couldnTSignThe") : t("couldnTSignThe2")}</h1>
                <Notice>{state.error}</Notice>
                <p className="text-sm leading-6 text-muted">{extension ? t("chooseSignInIn") : t("chooseSignInIn2")}</p>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
