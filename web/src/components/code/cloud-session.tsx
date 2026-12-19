"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useState } from "react";

import { Modal } from "@/components/ui/modal";
import type { CloudStatus } from "@/hooks/use-cloud-sessions";
import { canStartChoice, noticeOpen, transition, type ChoiceEffect, type ChoiceEvent, type ChoiceState, type SourceInfo } from "@/lib/cloud/cloud-choice-machine";
import { COMMIT } from "@/lib/cloud/protocol";
import { canStart, canStop, type CloudSessionState } from "@/lib/cloud/session-machine";
import { setSessionCloud } from "@/lib/agent/sessions";
import type { CodeSession } from "@/lib/agent/protocol";
import { desktopCall } from "@/lib/desktop/desktop-bridge";

type Reduced = { state: ChoiceState; effects: ChoiceEffect[] };
const reduce = (r: Reduced, ev: ChoiceEvent): Reduced => {
  const next = transition(r.state, ev);
  return next.state === r.state && !next.effects.length ? r : next;
};

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm read-only:text-muted";
const primary = "inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-6 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50";
const quiet = "inline-flex min-h-9 items-center justify-center rounded-full border border-border px-3 text-xs hover:bg-hover max-sm:min-h-11";

/**
 * Where a Code session's tools run (docs/product/cloud-coding.md#sessions-on-the-cloud-computer): **Local** (this
 * computer, the default) or **Cloud**, in the message box beside the permission mode, while the session has no messages
 * yet. Cloud opens the notice first; nothing is copied until Start. A session that runs in the cloud shows the banner
 * instead (`CloudBanner`), and can't go back to this computer.
 */
export function CloudChoice({ session, projectId, status }: { session: CodeSession; projectId: string; status: CloudStatus }) {
  const t = useTranslations("code.cloudSession");
  const notice = useCloudNotice(session, projectId, status);
  if (session.cloud || session.items.some((it) => it.kind === "user")) return notice.dialog;
  return (
    <>
      <select
        value="local"
        onChange={(e) => e.target.value === "cloud" && notice.open()}
        aria-label={t("where")}
        title={t("whereHint")}
        className="h-9 rounded-full bg-transparent px-2 text-sm text-muted hover:bg-hover hover:text-foreground max-sm:h-11"
      >
        <option value="local">{t("local")}</option>
        <option value="cloud">{t("cloud")}</option>
      </select>
      {notice.dialog}
    </>
  );
}

/**
 * The line above a cloud session's message box: that it runs in the cloud, on which copy, how long it has left, and
 * Stop and delete (or Start again once it has ended).
 */
export function CloudBanner({ session, projectId, status }: { session: CodeSession; projectId: string; status: CloudStatus }) {
  const t = useTranslations("code.cloudSession");
  const notice = useCloudNotice(session, projectId, status);
  const s: CloudSessionState | null = status.sessions[session.id] ?? null;
  const [now, setNow] = useState(() => Date.now());
  const expiresAt = s?.status === "live" ? s.run.expiresAt : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [expiresAt]);
  if (!session.cloud) return null;
  const copy = { repo: session.cloud.repo.replace(/^https:\/\//, ""), commit: session.cloud.commit.slice(0, 7) };
  const line = (() => {
    if (!s) return t("none");
    switch (s.status) {
      case "starting":
        return t("starting");
      case "live": {
        const minutes = Math.max(0, Math.ceil((s.run.expiresAt - now) / 60_000));
        if (s.link === "connected") return t("live", { provider: status.provider ?? "", minutes });
        if (s.link === "away") return t("away");
        return t("waiting");
      }
      case "stopping":
        return t("stopping");
      case "ended":
        if (s.error && s.why === "failed") return t("startFailed", { error: s.error });
        if (s.error) return t("stopFailed", { error: s.error });
        if (!s.cleaned) return t("pending");
        return s.why === "expired" ? t("expired") : s.why === "refused" ? t("refused") : t("stopped");
    }
  })();
  const stop = () => void desktopCall("code:cloud-stop", { session: session.id }).catch(() => undefined);
  return (
    <div role="status" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border px-3 py-2 text-xs">
      <span className="font-medium">{t("runsInCloud")}</span>
      <span className="min-w-0 truncate font-mono text-muted" title={`${session.cloud.repo} @ ${session.cloud.commit}`}>
        {t("copy", copy)}
      </span>
      <span className={`min-w-0 basis-full sm:basis-auto ${s?.status === "ended" && (s.error || s.why === "refused") ? "text-danger" : "text-muted"}`}>{line}</span>
      <span className="ml-auto flex gap-2">
        {canStop(s) && (
          <button type="button" onClick={stop} className={quiet}>
            {t("stop")}
          </button>
        )}
        {canStart(s) && status.offered && (
          <button type="button" onClick={notice.open} className={quiet}>
            {t("startAgain")}
          </button>
        )}
      </span>
      {notice.dialog}
    </div>
  );
}

/** The notice and its start (lib/cloud/cloud-choice-machine.ts), for a session that may not be a cloud one yet. */
function useCloudNotice(session: CodeSession, projectId: string, status: CloudStatus) {
  const t = useTranslations("code.cloudSession");
  const [{ state: s, effects }, dispatch] = useReducer(reduce, { state: { status: "closed", attempt: 0 }, effects: [] });
  const [repo, setRepo] = useState("");
  const [commit, setCommit] = useState("");
  // A session that is a cloud one already starts again on the same copy: its transcript is about that one.
  const fixed = session.cloud ?? null;

  useEffect(() => {
    for (const e of effects) void run(e);
    async function run(e: ChoiceEffect) {
      if (e.type === "load") {
        const source: SourceInfo | null = fixed
          ? { ...fixed, pushed: true }
          : await desktopCall<{ repo: string | null; commit: string | null; pushed: boolean }>("code:cloud-source", { project: projectId }).then(
              (v) => ({ repo: v.repo ?? "", commit: v.commit ?? "", pushed: v.pushed }),
              () => null,
            );
        setRepo(source?.repo ?? "");
        setCommit(source?.commit ?? "");
        dispatch({ type: "loaded", attempt: e.attempt, source });
        return;
      }
      try {
        await desktopCall("code:cloud-start", { session: session.id, repo: e.repo, commit: e.commit });
        if (!fixed) setSessionCloud(session.id, { repo: e.repo, commit: e.commit });
        dispatch({ type: "started", attempt: e.attempt });
      } catch (err) {
        dispatch({ type: "start-failed", attempt: e.attempt, error: err instanceof Error ? err.message : t("startError") });
      }
    }
  }, [effects, fixed, projectId, session.id, t]);

  const ok = /^https:\/\/\S+$/.test(repo.trim()) && COMMIT.test(commit.trim());
  const provider = status.provider ?? "";
  const dialog = noticeOpen(s) ? (
    <Modal open onClose={() => dispatch({ type: "close" })} title={t("title")} className="w-[min(36rem,calc(100vw-2rem))]">
      <div className="overflow-y-auto px-6 pt-2 pb-6 text-left text-sm">
        {s.status === "loading" ? (
          <p className="text-muted">{t("reading")}</p>
        ) : !status.relay || !status.provider ? (
          <p className="text-muted">{t("unavailable")}</p>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (ok) dispatch({ type: "start", repo: repo.trim(), commit: commit.trim() });
            }}
          >
            <p className="leading-6 text-muted">{t("intro", { provider })}</p>
            {status.open.length > 0 && <p role="alert" className="text-danger">{t("leftOpen")}</p>}
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("repo")}</span>
              <input className={field} value={repo} readOnly={!!fixed} onChange={(e) => setRepo(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} />
              <span className="text-xs text-muted">{t("repoHint")}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("commit")}</span>
              <input className={`${field} font-mono`} value={commit} readOnly={!!fixed} onChange={(e) => setCommit(e.target.value)} autoComplete="off" spellCheck={false} maxLength={40} />
              {"source" in s && s.source && !s.source.pushed && commit.trim() === s.source.commit && (
                <span className="text-xs text-danger">{t("notPushed")}</span>
              )}
            </label>
            <section className="rounded-xl border border-border p-4">
              <h3 className="font-medium">{t("before")}</h3>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted">
                <li>{t("seesCopy", { provider })}</li>
                <li>{t("publicOnly")}</li>
                <li>{t("limit", { minutes: status.minutes })}</li>
                <li>{t("stopAnytime")}</li>
                <li>{t("changesStay")}</li>
                <li>{t("nothingElse")}</li>
              </ul>
            </section>
            {s.status === "notice" && s.error && (
              <p role="alert" className="text-danger">
                {s.error}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={!ok || !canStartChoice(s)} className={primary}>
                {s.status === "starting" ? t("starting") : t("start")}
              </button>
              <button type="button" onClick={() => dispatch({ type: "close" })} className="inline-flex min-h-11 items-center justify-center rounded-full border border-border px-5 text-sm hover:bg-hover">
                {t("cancel")}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  ) : null;
  return { open: () => dispatch({ type: "open" }), dialog };
}
