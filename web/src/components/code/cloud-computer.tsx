"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState } from "react";

import { canCall, canStop, deletionConfirmed, transition, type CloudEffect, type CloudEvent, type CloudState, type RunInfo } from "@/lib/cloud/cloud-machine";
import { CloudCallError, openCloudLink, type CloudLink } from "@/lib/cloud/link";
import { COMMIT } from "@/lib/cloud/protocol";
import type { WorkerTool } from "@/lib/cloud/worker-tools";
import { connectRelay } from "@/lib/pairing/relay-client";

type Reduced = { state: CloudState; effects: CloudEffect[] };
const reduce = (r: Reduced, ev: CloudEvent): Reduced => {
  const next = transition(r.state, ev);
  return next.state === r.state && !next.effects.length ? r : next;
};

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 text-sm";
const button = "inline-flex min-h-11 items-center justify-center rounded-full border border-border px-4 text-sm hover:bg-hover disabled:opacity-50";

/**
 * The **New cloud computer** screen (docs/product/cloud-coding.md#what-you-see), behind NEURALGTR_CLOUD_CODING: before
 * anything is copied it names the provider, the repository and commit, that the provider sees that copy, the time limit
 * and **Stop and delete**. The lifecycle is lib/cloud/cloud-machine.ts; this is its driver. Closing the dialog keeps the
 * link; leaving the page forgets it, and the run can then only be stopped.
 */
export function CloudComputer() {
  const t = useTranslations("code.cloudComputer");
  const format = useFormatter();
  const [{ state: s, effects }, dispatch] = useReducer(reduce, { state: { status: "loading" }, effects: [] });
  const links = useRef(new Map<number, CloudLink>());
  const args = useRef(new Map<number, Record<string, unknown>>());
  const nextCall = useRef(0);
  const [repo, setRepo] = useState("");
  const [commit, setCommit] = useState("");
  const [path, setPath] = useState("README.md");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    fetch("/api/cloud/runs", { cache: "no-store", signal: AbortSignal.timeout(15_000) })
      .then(async (r): Promise<CloudEvent> => {
        if (!r.ok) return { type: "not-offered" };
        const v = (await r.json()) as { provider: { label: string } | null; relay: boolean; minutes: number; runs: RunInfo[] };
        return { type: "loaded", provider: v.provider?.label ?? null, relay: v.relay, minutes: v.minutes, runs: v.runs };
      })
      .catch((): CloudEvent => ({ type: "load-failed", error: "" }))
      .then((ev) => live && dispatch(ev));
    const map = links.current;
    return () => {
      live = false;
      for (const l of map.values()) l.close();
      map.clear();
    };
  }, []);

  // Effects run once each: the reducer hands out a new array for every transition that has some.
  useEffect(() => {
    for (const e of effects) void run(e);
    async function run(e: CloudEffect) {
      if (e.type === "close-link") {
        links.current.get(e.attempt)?.close();
        links.current.delete(e.attempt);
      } else if (e.type === "start") {
        try {
          const link = await openCloudLink({ origin: location.origin, connect: connectRelay, onState: (state) => dispatch({ type: "link", attempt: e.attempt, state }) });
          links.current.set(e.attempt, link);
          const r = await fetch("/api/cloud/runs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...e.copy, room: link.offer.room, key: link.offer.desktopKey, session: link.session }),
            signal: AbortSignal.timeout(90_000),
          });
          const v = (await r.json().catch(() => ({}))) as { run?: RunInfo; error?: string };
          if (!r.ok || !v.run) return dispatch({ type: "start-failed", attempt: e.attempt, error: v.error || t("startFailed") });
          link.bind(v.run.id, e.copy.commit);
          dispatch({ type: "started", attempt: e.attempt, run: v.run });
        } catch {
          dispatch({ type: "start-failed", attempt: e.attempt, error: t("startFailed") });
        }
      } else if (e.type === "call") {
        const link = links.current.get(e.attempt);
        const a = args.current.get(e.id) ?? {};
        args.current.delete(e.id);
        try {
          if (!link) throw new CloudCallError("");
          const out = await link.call(e.tool, a);
          dispatch({ type: "called", attempt: e.attempt, id: e.id, outcome: { tool: e.tool, ok: true, ...out } });
        } catch (err) {
          dispatch({ type: "called", attempt: e.attempt, id: e.id, outcome: { tool: e.tool, ok: false, error: err instanceof Error ? err.message : String(err) } });
        }
      } else {
        try {
          const r = await fetch(`/api/cloud/runs?id=${encodeURIComponent(e.runId)}`, { method: "DELETE", signal: AbortSignal.timeout(90_000) });
          const v = (await r.json().catch(() => ({}))) as { run?: RunInfo; error?: string };
          if (!r.ok || !v.run) return dispatch({ type: "stop-failed", attempt: e.attempt, error: v.error || String(r.status) });
          dispatch({ type: "stopped", attempt: e.attempt, run: v.run });
        } catch (err) {
          dispatch({ type: "stop-failed", attempt: e.attempt, error: err instanceof Error ? err.message : String(err) });
        }
      }
    }
  }, [effects, t]);

  // The time left, and a stop when it runs out (the provider ends it anyway).
  const expiresAt = s.status === "live" ? s.run.expiresAt : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const id = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= expiresAt) dispatch({ type: "stop" });
    }, 15_000);
    return () => clearInterval(id);
  }, [expiresAt]);

  const call = (tool: WorkerTool, a: Record<string, unknown>) => {
    const id = ++nextCall.current;
    args.current.set(id, a);
    dispatch({ type: "call", id, tool });
  };

  if (s.status === "loading") return <p className="text-sm text-muted">{t("loading")}</p>;
  if (s.status === "off") return null;
  if (s.status === "unavailable") return <p className="text-sm text-muted">{s.reason === "relay" ? t("noRelay") : t("noProvider")}</p>;

  const stopButton = canStop(s) && (
    <button type="button" onClick={() => dispatch({ type: "stop" })} className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground hover:opacity-90">
      {t("stop")}
    </button>
  );

  if (s.status === "idle") {
    const ok = /^https:\/\/\S+$/.test(repo.trim()) && COMMIT.test(commit.trim());
    return (
      <div className="flex flex-col gap-4 text-sm">
        <p className="leading-6 text-muted">{t("intro", { provider: s.provider })}</p>
        {s.open ? (
          <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
            <p>{t("leftOpen")}</p>
            <div>{stopButton}</div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (ok) dispatch({ type: "start", copy: { repo: repo.trim(), commit: commit.trim() } });
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("repo")}</span>
              <input className={field} value={repo} onChange={(e) => setRepo(e.target.value)} inputMode="url" autoComplete="off" spellCheck={false} data-autofocus />
              <span className="text-xs text-muted">{t("repoHint")}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{t("commit")}</span>
              <input className={`${field} font-mono`} value={commit} onChange={(e) => setCommit(e.target.value)} autoComplete="off" spellCheck={false} maxLength={40} />
              <span className="text-xs text-muted">{t("commitHint")}</span>
            </label>
            <section className="rounded-xl border border-border p-4">
              <h3 className="font-medium">{t("before")}</h3>
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted">
                <li>{t("seesCopy", { provider: s.provider })}</li>
                <li>{t("publicOnly")}</li>
                <li>{t("limit", { minutes: s.minutes })}</li>
                <li>{t("stopAnytime")}</li>
                <li>{t("nothingElse")}</li>
              </ul>
            </section>
            {s.error && <p role="alert" className="text-red-600 dark:text-red-400">{s.error}</p>}
            <div>
              <button type="submit" disabled={!ok} className="inline-flex min-h-11 items-center justify-center rounded-full bg-accent px-6 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50">
                {t("start")}
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  if (s.status === "starting") return <p className="text-sm text-muted">{t("starting")}</p>;
  if (s.status === "stopping") return <p className="text-sm text-muted">{t("stopping")}</p>;
  if (s.status === "stopped")
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p>
          {s.error
            ? t("stopFailed", { error: s.error })
            : deletionConfirmed(s)
              ? t("confirmed", { provider: s.provider, time: format.dateTime(new Date(s.run!.cleanedAt!), "time") })
              : t("pending")}
        </p>
        <div>
          <button type="button" onClick={() => dispatch({ type: "again" })} className={button}>
            {t("startAnother")}
          </button>
        </div>
      </div>
    );

  const minutes = Math.min(s.minutes, Math.max(0, Math.ceil((s.run.expiresAt - now) / 60_000)));
  const ready = canCall(s);
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p role="status" className={s.link === "refused" ? "text-red-600 dark:text-red-400" : "text-muted"}>
        {s.link === "connected"
          ? t("connected", { commit: s.copy.commit.slice(0, 12), minutes })
          : s.link === "away"
            ? t("away")
            : s.link === "refused"
              ? t("refused")
              : t("waiting")}
      </p>
      <p className="break-all font-mono text-xs text-muted">{s.copy.repo}</p>
      <section className="flex flex-col gap-3">
        <h3 className="font-medium">{t("checks")}</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!ready} onClick={() => call("git_status", {})} className={button}>
            {t("gitStatus")}
          </button>
          <button type="button" disabled={!ready} onClick={() => call("list_dir", { path: ".", depth: 2 })} className={button}>
            {t("listFiles")}
          </button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input aria-label={t("path")} className={`${field} font-mono`} value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} />
          <button type="button" disabled={!ready || !path.trim()} onClick={() => call("read_file", { path: path.trim() })} className={`${button} shrink-0`}>
            {t("readFile")}
          </button>
        </div>
        {s.calling ? (
          <p className="text-muted">{t("running")}</p>
        ) : s.last?.ok ? (
          <>
            <pre className="max-h-80 overflow-auto rounded-lg bg-surface p-3 font-mono text-xs whitespace-pre-wrap">{s.last.output}</pre>
            {s.last.cut && <p className="text-xs text-muted">{t("cut")}</p>}
          </>
        ) : s.last ? (
          <p role="alert" className="text-red-600 dark:text-red-400">{t("failed", { error: s.last.error })}</p>
        ) : null}
      </section>
      <p className="text-xs text-muted">{t("keepsRunning")}</p>
      <div>{stopButton}</div>
    </div>
  );
}
