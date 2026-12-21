"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, type ReactNode } from "react";

import { Notice } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { LinkIcon, UsersIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { useAccount } from "@/hooks/use-account";
import { useAccountFeatures } from "@/hooks/use-account-features";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import type { CodeSession } from "@/lib/agent/protocol";
import { shareSession } from "@/lib/agent/session-share";
import { codeShareApi, shareUrl } from "@/lib/sharing/client";
import { errorOf, initialCodeShare, isBusy, isStale, shareOf, transition, type CodeShareAction } from "@/lib/sharing/code-share-machine";
import type { SharedCodeSession } from "@/lib/sharing/types";

import { Blocked } from "./share-dialog";
import { PanelLabel, SharingNotes } from "./share-panel";

/** A request that hangs ends as a failure, so the dialog never stays busy. */
const TIMEOUT_MS = 30_000;

const withTimeout = <T,>(p: Promise<T>, message: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), TIMEOUT_MS))]);

/**
 * **Share link** for a Code session (docs/product/sharing.md#code-session-links): a read-only link to the session, made
 * from **Export to share**'s stripped copy and kept on the account's service. The person chooses whether the changed
 * lines go too; **Update link** sends the session as it is now, **New link** replaces the address, **Delete link** ends it.
 * `roots`: the folders the session worked in, replaced by `<project>`.
 */
export function CodeShareDialog({ open, onClose, session, roots }: { open: boolean; onClose: () => void; session: CodeSession; roots: readonly string[] }) {
  const t = useTranslations("share.codeShare");
  const account = useAccount();
  const desktop = useDesktopAccount();
  const features = useAccountFeatures(account.info, account.refresh);
  const desktopAccount = desktop.account;

  let body: ReactNode;
  if (desktopAccount && desktopAccount.status !== "signed-in")
    body = (
      <Blocked icon={<UsersIcon size={20} />} text={desktopAccount.status === "waiting" ? t("waitingForSignIn") : t("signInToShare")}>
        {desktopAccount.status === "signed-out" && (
          <button type="button" onClick={() => void desktop.signIn()} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
            {t("signIn")}
          </button>
        )}
      </Blocked>
    );
  else if (features.off("sharing")) body = <Blocked icon={<UsersIcon size={20} />} text={t("sharingOff")} />;
  else if (!account.info) body = <p className="py-6 text-center text-sm text-muted">{t("loading")}</p>;
  else if (account.info.mode === "off") body = <Blocked icon={<UsersIcon size={20} />} text={t("accountsOff")} />;
  else if (!account.info.user)
    body = (
      <Blocked icon={<UsersIcon size={20} />} text={t("signInToShare")}>
        <a href="/login?next=/app/code" className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
          {t("signIn")}
        </a>
      </Blocked>
    );
  else body = <SharePanel session={session} roots={roots} open={open} onDone={onClose} base={desktopAccount?.server} />;

  return (
    <Modal open={open} onClose={onClose} title={t("title", { title: session.title })}>
      <div className="flex flex-col gap-5 overflow-y-auto px-6 pt-1 pb-5">{body}</div>
    </Modal>
  );
}

function SharePanel({ session, roots, open, onDone, base }: { session: CodeSession; roots: readonly string[]; open: boolean; onDone: () => void; base?: string }) {
  const t = useTranslations("share.codeShare");
  const [state, dispatch] = useReducer(transition, initialCodeShare);
  const attempt = useRef(0);
  const failed = t("failed");

  // Looks up the session's link each time the dialog opens or shows another session.
  useEffect(() => {
    if (!open) return dispatch({ type: "close" });
    const id = ++attempt.current;
    dispatch({ type: "open", attempt: id });
    withTimeout(codeShareApi.find(session.id), failed)
      .then((share) => dispatch({ type: "loaded", attempt: id, share }))
      .catch((e: unknown) => dispatch({ type: "load-failed", attempt: id, error: e instanceof Error ? e.message : failed }));
  }, [open, session.id, failed]);

  const share = shareOf(state);
  const busy = isBusy(state);
  const diffs = state.status === "closed" ? false : state.diffs;

  const act = (action: CodeShareAction) => {
    if (state.status !== "ready") return;
    const id = ++attempt.current;
    dispatch({ type: "start", attempt: id, action });
    const req: Promise<SharedCodeSession | null> =
      action === "share"
        ? codeShareApi.share(session.id, shareSession(session, { roots, diffs: state.diffs }))
        : action === "new-link" && state.share
          ? codeShareApi.newLink(state.share.id)
          : state.share
            ? codeShareApi.remove(state.share.id).then(() => null)
            : Promise.resolve(null);
    withTimeout(req, failed)
      .then((next) => dispatch({ type: "done", attempt: id, share: next }))
      .catch((e: unknown) => dispatch({ type: "failed", attempt: id, error: e instanceof Error ? e.message : failed }));
  };

  if (state.status === "loading" || state.status === "closed") return <p className="py-6 text-center text-sm text-muted">{t("loading")}</p>;
  if (state.status === "load-failed") return <Notice>{state.error}</Notice>;

  const removed = share?.status === "removed";
  const url = share?.link ? shareUrl(share.link, base) : null;
  return (
    <>
      <p className="text-sm leading-6 text-muted">{t("intro")}</p>
      <label className="flex items-start gap-3 rounded-2xl border border-border px-4 py-3">
        <input
          type="checkbox"
          checked={diffs}
          disabled={busy || removed}
          onChange={(e) => dispatch({ type: "set-diffs", diffs: e.target.checked })}
          className="mt-1 size-4 shrink-0 accent-[var(--accent)]"
        />
        <span className="min-w-0">
          <span className="block text-sm font-medium">{t("includeChanges")}</span>
          <span className="block text-xs leading-5 text-muted">{t("includeChangesHint")}</span>
        </span>
      </label>
      {removed && <Notice>{t("removed", { reason: share.removedReason || "none" })}</Notice>}
      {url && (
        <section className="flex flex-col gap-2">
          <PanelLabel>{t("link")}</PanelLabel>
          <div className="flex items-center gap-2 rounded-2xl border border-border bg-surface p-1.5 pl-3">
            <LinkIcon size={15} className="shrink-0 text-muted" />
            <input readOnly value={url} aria-label={t("link")} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 bg-transparent font-mono text-xs text-muted outline-none" />
            <CopyButton text={url} label={t("copyLink")} showText className="shrink-0 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground" />
          </div>
          {isStale(state, session.updatedAt) && <p className="px-2 text-xs text-muted">{t("stale")}</p>}
        </section>
      )}
      <SharingNotes open={!share} items={[t("notes.shows"), t("notes.removed"), t("notes.changes"), t("notes.stored"), t("notes.report")]} />
      {errorOf(state) && <Notice>{errorOf(state)}</Notice>}
      <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:flex-wrap sm:items-center">
        {share && !removed && (
          <>
            <button type="button" disabled={busy} onClick={() => window.confirm(t("confirmDelete")) && act("delete")} className="min-h-10 rounded-full px-3 text-sm text-danger hover:bg-hover disabled:opacity-50">
              {t("deleteLink")}
            </button>
            <button type="button" disabled={busy} onClick={() => act("new-link")} className="min-h-10 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground disabled:opacity-50">
              {t("newLink")}
            </button>
          </>
        )}
        <div className="flex gap-2 sm:ml-auto">
          {!removed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => act("share")}
              className="min-h-10 flex-1 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground disabled:opacity-50 sm:flex-none"
            >
              {state.status === "working" && state.action === "share" ? t("sharing") : share ? t("update") : t("create")}
            </button>
          )}
          <button type="button" onClick={onDone} className="min-h-10 flex-1 rounded-full border border-border px-5 text-sm hover:bg-hover sm:flex-none">
            {t("done")}
          </button>
        </div>
      </div>
    </>
  );
}
