"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Markdown } from "@/components/chat/markdown";
import { ArrowLeftIcon, ArrowUpIcon, ClockIcon, LogoLockup, StopIcon } from "@/components/ui/icons";
import { usePhone } from "@/hooks/use-phone";
import { usePhonePush } from "@/hooks/use-phone-push";
import { useYesGuard } from "@/hooks/use-yes-guard";
import type { AgentItem } from "@/lib/agent/loop";
import type { Approval, CodeSession, HostCommand, RunView } from "@/lib/agent/protocol";
import { waitingCall, wouldRun } from "@/lib/agent/question";
import { alwaysKeeps, describeCall, isMcpTool } from "@/lib/agent/tools";
import { WholeText } from "@/components/code/whole-text";
import { statusLine } from "@/lib/pairing/phone-machine";
import { pushBusy, pushLine } from "@/lib/pairing/push-machine";

/** The relay's refusal, said for a phone that is paired to watch only. */
const explain = (e: unknown, watchOnly: string) => {
  const m = e instanceof Error ? e.message : String(e);
  return m === "This client can't do that." ? watchOnly : m;
};

/**
 * NeuralGTR Code on a paired phone (docs/product/phone.md#the-phone-page): the computer's sessions, live, with what
 * a phone may do: answer the agent's questions, steer a running turn and stop it. Starting work stays on the computer.
 */
export function PhoneApp() {
  const t = useTranslations("pairing.phoneApp");
  const format = useFormatter();
  const { state, view, command, forget, client, push } = usePhone();
  const notifications = usePhonePush(push);
  const [open, setOpen] = useState<string | null>(null);
  // A device with full access works in the whole Code workspace instead (docs/product/remote.md), where the site offers it.
  const checked = useRef(false);
  const live = state.status === "live";
  useEffect(() => {
    if (!live || checked.current) return;
    checked.current = true;
    void (async () => {
      const offered = await fetch("/api/remote", { cache: "no-store" })
        .then((r) => (r.ok ? (r.json() as Promise<{ on?: boolean }>) : { on: false }))
        .catch(() => ({ on: false }));
      if (!offered.on) return;
      const full = await client()
        ?.call("code:info")
        .then(
          () => true,
          () => false,
        );
      if (full) window.location.replace("/app/code");
    })();
  }, [live, client]);
  const sessions = Object.values(view.sessions).sort((a, b) => Number(!!view.running[b.id]) - Number(!!view.running[a.id]) || b.updatedAt - a.updatedAt);
  const session = open ? view.sessions[open] : null;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-border bg-background px-4">
        {session ? (
          <button
            type="button"
            onClick={() => setOpen(null)}
            aria-label={t("allSessions")}
            className="-ml-2 flex h-10 w-10 items-center justify-center rounded-full hover:bg-hover"
          >
            <ArrowLeftIcon size={18} />
          </button>
        ) : (
          <LogoLockup height={20} />
        )}
        <p className="min-w-0 flex-1 truncate text-[15px] font-medium">{session?.title ?? ""}</p>
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${state.status === "live" ? "bg-green-500" : "bg-border"}`} aria-hidden />
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-6">
        {state.status !== "live" && <p className="py-4 text-sm leading-6 text-muted">{statusLine(state)}</p>}
        {state.status === "unpaired" && (
          <p className="text-sm leading-6 text-muted">
            {t.rich("onYourComputerOpen", { b: (chunks) => <b>{chunks}</b> })}
          </p>
        )}
        {session ? (
          <SessionView session={session} running={view.running[session.id] ?? null} command={command} />
        ) : (
          <ul className="flex flex-col">
            {sessions.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setOpen(s.id)} className="flex w-full items-center gap-3 border-b border-border py-4 text-left">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${view.running[s.id]?.pending ? "bg-amber-500" : view.running[s.id] ? "bg-accent" : "bg-transparent"}`}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{s.title}</span>
                    <span className="block text-xs text-muted">
                      {view.running[s.id]?.pending ? t("waitingForYourAnswer") : view.running[s.id] ? t("working") : format.dateTime(new Date(s.updatedAt), "full")}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {state.status === "live" && sessions.length === 0 && <p className="py-6 text-sm text-muted">{t("noCodeSessionsOn")}</p>}
          </ul>
        )}
        {!session && live && <NotificationsSwitch {...notifications} />}
        {!session && (state.status === "live" || state.status === "waiting") && (
          <button type="button" onClick={forget} className="mt-auto self-center pt-10 text-sm text-muted underline">
            {t("unpairThisPhone")}
          </button>
        )}
      </main>
    </div>
  );
}

/** Notifications on this phone when a session waits for an answer or finishes (docs/product/phone.md#notifications). */
function NotificationsSwitch({ state, enable, disable }: ReturnType<typeof usePhonePush>) {
  const t = useTranslations("pairing.phoneApp");
  if (state.status === "checking") return null;
  const on = state.status === "on" || (state.status === "working" && state.goal === "off");
  const can = state.status === "on" || state.status === "off";
  const line = pushLine(state);
  return (
    <div className="mt-6 border-t border-border pt-4">
      <label className="flex min-h-11 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px]">{t("notifications")}</span>
          <span className="block text-xs text-muted">{t("whenASessionWaits")}</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={!can || pushBusy(state)}
          onChange={() => (on ? disable() : enable())}
          className="h-6 w-6 shrink-0 accent-[var(--accent)]"
        />
      </label>
      {line && <p className={`mt-1 text-xs leading-5 ${state.status === "off" ? "text-red-500" : "text-muted"}`}>{line}</p>}
    </div>
  );
}

function SessionView({
  session,
  running,
  command,
}: {
  session: CodeSession;
  running: RunView | null;
  command: (c: HostCommand) => Promise<unknown>;
}) {
  const tr = useTranslations("pairing.phoneApp");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (cmd: HostCommand) => {
    setBusy(true);
    setError(null);
    try {
      await command(cmd);
      return true;
    } catch (e) {
      setError(explain(e, tr("watchOnly")));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const pending = waitingCall(session.items, running?.pending);
  const takes = useYesGuard(running?.pending);
  const ask = useTranslations("code.toolCard.ask");
  const code = pending ? wouldRun(pending) : null;
  const always = pending && alwaysKeeps(pending.name, pending.args, pending.onceOnly);
  const answer = (approval: Approval) => void (takes(approval) && act({ type: "session.answer", id: session.id, ask: running?.pending?.ask, approval }));
  /** Steers the running turn, or with `queue` sends the message when it ends (docs/product/code.md#steering). */
  const steer = (queue: boolean) => {
    const t = text.trim();
    if (t) void act({ type: "session.steer", id: session.id, text: t, ...(queue ? { queue: true } : {}) }).then((ok) => ok && setText(""));
  };

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex flex-col gap-4 py-4">
        {session.items.slice(-60).map((item) => (
          <Item key={item.id} item={item} />
        ))}
        {running?.queue.map((q) => (
          <div key={q.id} className="flex max-w-[85%] flex-col items-end gap-1 self-end">
            <div className="rounded-3xl border border-dashed border-border px-4 py-2 text-[15px] leading-6 break-words whitespace-pre-wrap">
              {q.kind === "user" ? q.text : ""}
            </div>
            <span className="text-xs text-muted">{q.kind === "user" && q.queued ? tr("sentWhenThisTurn") : tr("addedBeforeTheNext")}</span>
          </div>
        ))}
      </div>
      <div className="sticky bottom-0 mt-auto flex flex-col gap-3 bg-background pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {error && <p className="text-sm leading-5 text-red-600 dark:text-red-400">{error}</p>}
        {pending && (
          <div className="rounded-2xl border border-border p-4">
            {code === null || isMcpTool(pending.name) ? (
              <>
                <p className="text-sm font-medium">{tr("theAgentAsksTo")}</p>
                <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted">{describeCall(pending.name, pending.args)}</p>
              </>
            ) : (
              <p className="text-sm font-medium">{pending.name === "browser_eval" ? ask("script") : ask("command")}</p>
            )}
            {/* The whole of it, line by line, with the buttons always on screen. */}
            {code !== null && (
              <div className="mt-2 overflow-hidden rounded-lg bg-surface">
                <WholeText text={code} className="max-h-[40dvh] text-[13px] leading-5" />
              </div>
            )}
            {pending.notice && <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted">{pending.notice}</p>}
            {pending.name === "request_secret" && <p className="mt-2 text-sm">{tr("secretAtComputer")}</p>}
            <div className={`mt-3 grid gap-2 ${always ? "grid-cols-3" : "grid-cols-2"}`}>
              <button
                type="button"
                disabled={busy || pending.name === "request_secret"}
                onClick={() => answer("once")}
                className="h-11 rounded-full bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50"
              >
                {tr("allow")}
              </button>
              {always && (
                <button type="button" disabled={busy} onClick={() => answer("always")} className="h-11 rounded-full border border-border text-sm disabled:opacity-50">
                  {tr("always")}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => answer("deny")}
                className="h-11 rounded-full border border-border text-sm disabled:opacity-50"
              >
                {tr("deny")}
              </button>
            </div>
          </div>
        )}
        {running ? (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              steer(false);
            }}
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={1}
              placeholder={tr("steerTellTheAgent")}
              aria-label={tr("steerTheRunningTurn")}
              className="field-sizing-content max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-3xl border border-border bg-background px-4 py-2.5 text-[16px] outline-none focus:border-muted"
            />
            {/* Only with something to send: a phone has no room for them beside the hint. */}
            {text.trim() && (
              <>
                <button
                  type="submit"
                  disabled={busy}
                  aria-label={tr("send")}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground disabled:opacity-40"
                >
                  <ArrowUpIcon size={18} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => steer(true)}
                  aria-label={tr("sendWhenThisTurn")}
                  title={tr("sendWhenThisTurn")}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border disabled:opacity-40"
                >
                  <ClockIcon size={16} />
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void act({ type: "session.stop", id: session.id })}
              aria-label={tr("stop")}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border"
            >
              <StopIcon size={16} />
            </button>
          </form>
        ) : (
          <p className="text-center text-xs text-muted">{tr("notRunningStartNew")}</p>
        )}
      </div>
    </div>
  );
}

function Item({ item }: { item: AgentItem }) {
  if (item.kind === "user")
    return item.auto ? null : (
      <div className="max-w-[85%] self-end rounded-3xl bg-accent-soft px-4 py-2 text-[15px] leading-6 break-words whitespace-pre-wrap">{item.text}</div>
    );
  if (item.kind === "assistant")
    return item.text ? (
      <div className="text-[15px] leading-7 break-words">
        <Markdown text={item.text} streaming={item.streaming} />
      </div>
    ) : null;
  if (item.kind === "tool")
    return (
      <p className="truncate text-xs text-muted">
        {item.status === "running" || item.status === "waiting" ? "… " : item.status === "done" ? "✓ " : "✕ "}
        {describeCall(item.name, item.args)}
      </p>
    );
  return null;
}
