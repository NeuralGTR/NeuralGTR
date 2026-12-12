"use client";

import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useEffect, useReducer } from "react";

import { LogoLockup } from "@/components/ui/icons";
import { api, ApiError } from "@/lib/accounts/client";
import { idleInvite, pendingToken, transition, type InviteEffect, type InviteEvent, type InviteState } from "@/lib/sharing/model-invite-machine";
import type { JoinedModelShare, ModelShareInvite } from "@/lib/sharing/model-shares";

/** The token kept across signing in: the fragment doesn't survive the round trip, and a query would reach logs. */
const KEEP = "neuralgtr.modelInvite";

type Machine = { state: InviteState; effects: InviteEffect[] };
const reduce = (m: Machine, ev: InviteEvent): Machine => {
  const r = transition(m.state, ev);
  return r.state === m.state ? m : r;
};

/** The token from the link's fragment (taken out of the address bar), or the one kept while signing in. */
function takeToken(): string | null {
  const hash = window.location.hash.slice(1);
  if (hash) history.replaceState(null, "", window.location.pathname);
  const kept = sessionStorage.getItem(KEEP);
  sessionStorage.removeItem(KEEP);
  return hash || kept;
}

const failure = (attempt: number, e: unknown): InviteEvent => ({
  type: "failed",
  attempt,
  status: e instanceof ApiError ? e.status : 0,
  error: e instanceof Error ? e.message : String(e),
});

/** Opening an invite link to someone's shared model (docs/product/sharing.md#shared-models). */
export function ModelInvitePage() {
  const t = useTranslations("share.modelInvite");
  const format = useFormatter();
  const [m, dispatch] = useReducer(reduce, { state: idleInvite, effects: [] });

  useEffect(() => {
    dispatch({ type: "open", token: takeToken() });
    // A second invite link opened in this tab changes only the fragment, which doesn't load the page again.
    const onHash = () => window.location.hash.length > 1 && dispatch({ type: "open", token: takeToken() });
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    for (const e of m.effects) {
      if (e.type === "preview")
        void api<{ invite: ModelShareInvite }>("/api/model-shares/join", {
          body: { token: e.token },
        }).then(
          (r) =>
            dispatch({
              type: "previewed",
              attempt: e.attempt,
              invite: r.invite,
            }),
          (err: unknown) => dispatch(failure(e.attempt, err)),
        );
      if (e.type === "join")
        void api<{ share: JoinedModelShare }>("/api/model-shares/join", {
          body: { token: e.token, join: true },
        }).then(
          (r) =>
            dispatch({
              type: "joined",
              attempt: e.attempt,
              name: r.share.name,
            }),
          (err: unknown) => dispatch(failure(e.attempt, err)),
        );
    }
  }, [m.effects]);

  const s = m.state;
  const keep = pendingToken(s);
  useEffect(() => {
    if (keep) sessionStorage.setItem(KEEP, keep);
  }, [keep]);

  const button = "rounded-full bg-accent px-5 py-2.5 text-center text-sm font-medium text-accent-foreground disabled:opacity-60";
  return (
    <div className="flex min-h-dvh flex-col bg-background px-6 pb-10 text-foreground">
      <header className="flex h-14 items-center">
        <LogoLockup height={20} />
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4" aria-live="polite">
        {(s.status === "idle" || s.status === "loading") && <p className="text-[15px] text-muted">{t("loading")}</p>}
        {s.status === "no-link" && <p className="text-[15px] leading-6 text-muted">{t("noLink")}</p>}
        {s.status === "sign-in" && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("signInTitle")}</h1>
            <p className="text-[15px] leading-6 text-muted">{t("signInBody")}</p>
            <a href="/login?next=/join/models" className={`${button} self-start`}>
              {t("signIn")}
            </a>
          </>
        )}
        {(s.status === "ready" || s.status === "joining") && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("title", { owner: s.invite.owner, name: s.invite.name })}</h1>
            <ul className="flex flex-col gap-1.5 text-[15px] leading-6 text-muted">
              <li>
                {t("models", {
                  list: format.list(s.invite.models, "and"),
                  count: s.invite.models.length,
                })}
              </li>
              <li>{t("limit", { perDay: s.invite.perDay })}</li>
              <li>{t("where", { provider: s.invite.provider ?? "none", owner: s.invite.owner })}</li>
            </ul>
            <p className="rounded-2xl bg-surface px-4 py-3 text-sm leading-5 text-muted">{t("privacy", { owner: s.invite.owner })}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={s.status === "joining"} onClick={() => dispatch({ type: "join" })} className={button}>
                {s.status === "joining" ? t("joining") : t("join")}
              </button>
              <Link href="/app" className="rounded-full px-5 py-2.5 text-sm font-medium text-muted hover:bg-hover">
                {t("notNow")}
              </Link>
            </div>
          </>
        )}
        {s.status === "joined" && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("joinedTitle", { name: s.name })}</h1>
            <p className="text-[15px] leading-6 text-muted">{t("joinedBody")}</p>
            <Link href="/app" className={`${button} self-start`}>
              {t("start")}
            </Link>
          </>
        )}
        {s.status === "failed" && (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">{t("failedTitle")}</h1>
            <p className="text-[15px] leading-6 text-muted">{s.error}</p>
          </>
        )}
      </main>
    </div>
  );
}
