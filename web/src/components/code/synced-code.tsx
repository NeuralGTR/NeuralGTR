"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";

import { Markdown } from "@/components/chat/markdown";
import { Modal } from "@/components/ui/modal";
import { ArrowLeftIcon, CodeIcon, MonitorIcon, TerminalIcon } from "@/components/ui/icons";
import { computerReach, openAfterConnect, type ComputerList, type ComputerReach, type ListedComputer } from "@/lib/pairing/computers";
import { DOWNLOAD_URL } from "@/lib/site";
import { useSyncedCodeSessions, type SyncedCodeSession } from "@/lib/sync/code-sessions";

// The cloud computer's screen loads only when it's opened (docs/product/web.md#loading-speed).
const CloudComputer = dynamic(() => import("./cloud-computer").then((m) => m.CloudComputer), { ssr: false });

/** How often the list of computers is read again while the page is visible, to see one come on or go off. */
const POLL_MS = 60_000;

/**
 * Code in a browser signed in to an account (docs/product/sync.md#code-sessions): every Code session the account's
 * computers synced, grouped by computer, and what happened in each, even while that computer is off. Messages are
 * sent on the computer the session runs on, so the send area says whether it's on: when it is, **Continue on …** asks
 * it (once, in a native dialog there) to let this browser in, and the whole Code workspace opens on that session
 * (components/code/remote-code.tsx). `relayOffered`: this site runs the relay a browser reaches a computer through.
 */
export function SyncedCode({
  frame,
  relayOffered,
  connecting = null,
  onPairByLink,
  cloud = false,
}: {
  frame: (content: ReactNode) => ReactNode;
  relayOffered: boolean;
  /** The account id of the computer this browser is paired with and connecting to: it isn't offered a new pairing. */
  connecting?: string | null;
  /** Pair with a link or QR code instead (the computer isn't signed in to this account). */
  onPairByLink?: () => void;
  /** The server offers a New cloud computer (docs/product/cloud-coding.md, NEURALGTR_CLOUD_CODING). */
  cloud?: boolean;
}) {
  const t = useTranslations("code.syncedCode");
  const sessions = useSyncedCodeSessions();
  const computers = useComputerList(relayOffered);
  const [open, setOpen] = useState<string | null>(null);

  // Computers with their sessions, the most recently used first.
  const groups = useMemo(() => {
    const by = new Map<string, SyncedCodeSession[]>();
    for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) by.set(s.computer.id, [...(by.get(s.computer.id) ?? []), s]);
    return [...by.values()];
  }, [sessions]);

  const cloudEntry = cloud ? <CloudEntry /> : null;
  if (!sessions.length) return <>{frame(<Empty onPairByLink={onPairByLink} cloud={cloudEntry} />)}</>;

  // On a wide screen a session is always open (the latest, until one is picked); on a phone, the list until one is.
  const shown = sessions.find((s) => s.id === open) ?? groups[0][0];
  const reach = (id: string) => computerReach(computers, id, relayOffered, connecting);

  return frame(
    <div className="flex min-h-0 w-full flex-1">
      <nav aria-label={t("sessions")} className={`${open ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col gap-5 overflow-y-auto px-3 pb-6 md:w-72 md:border-r md:border-border`}>
        {cloudEntry}
        {groups.map((list) => (
          <section key={list[0].computer.id}>
            <h2 className="flex items-center gap-2 px-2 pb-1 text-xs font-medium text-muted">
              <StatusDot reach={reach(list[0].computer.id)} />
              <span className="truncate">{list[0].computer.name}</span>
            </h2>
            <ul className="flex flex-col">
              {list.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(s.id)}
                    aria-current={s.id === shown.id ? "true" : undefined}
                    className={`flex min-h-11 w-full flex-col items-start justify-center rounded-lg px-2 py-1.5 text-left hover:bg-hover ${s.id === shown.id ? "md:bg-hover" : ""}`}
                  >
                    <span className="w-full truncate text-sm">{s.title || t("untitled")}</span>
                    {s.project && <span className="w-full truncate text-xs text-muted">{s.project}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
      <Transcript session={shown} reach={reach(shown.computer.id)} className={open ? "flex" : "hidden md:flex"} onBack={() => setOpen(null)} />
    </div>,
  );
}

function Transcript({ session, reach, className, onBack }: { session: SyncedCodeSession; reach: ComputerReach; className: string; onBack: () => void }) {
  const t = useTranslations("code.syncedCode");
  return (
    <article className={`${className} min-w-0 flex-1 flex-col`}>
      <header className="flex items-center gap-2 px-4 pb-3">
        <button type="button" onClick={onBack} aria-label={t("allSessions")} className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover md:hidden">
          <ArrowLeftIcon size={18} />
        </button>
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold">{session.title || t("untitled")}</h1>
          <p className="truncate text-xs text-muted">{session.project ? t("projectOn", { project: session.project, computer: session.computer.name }) : session.computer.name}</p>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6">
        {session.earlier > 0 && <p className="text-center text-xs text-muted">{t("earlier", { count: session.earlier, computer: session.computer.name })}</p>}
        {session.entries.map((e, i) =>
          e.kind === "user" ? (
            <p key={i} className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl bg-surface px-4 py-2.5 text-sm">
              {e.text}
            </p>
          ) : e.kind === "assistant" ? (
            <div key={i} className="text-sm">
              <Markdown text={e.text} />
            </div>
          ) : (
            <p key={i} className="flex items-center gap-2 text-xs text-muted">
              <TerminalIcon size={14} />
              {t("tools", { count: e.count, failed: e.failed })}
            </p>
          ),
        )}
      </div>
      <SendArea session={session} reach={reach} />
    </article>
  );
}

/** Where the message box would be: what sending from here needs, given the session's computer. */
function SendArea({ session, reach }: { session: SyncedCodeSession; reach: ComputerReach }) {
  const t = useTranslations("code.syncedCode");
  const format = useFormatter();
  const computer = session.computer.name;
  // Connecting with this browser's pairing: the workspace opens on the session shown here once it's connected.
  useEffect(() => {
    if (reach.status === "connecting") openAfterConnect(session.id);
  }, [reach.status, session.id]);
  let body: ReactNode;
  if (reach.status === "on")
    body = (
      <>
        <p className="text-sm text-muted">{t("send.on", { computer })}</p>
        <a
          href={reach.pair}
          onClick={() => openAfterConnect(session.id)}
          className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground hover:opacity-90 sm:w-auto"
        >
          {t("send.continueOn", { computer })}
        </a>
      </>
    );
  else
    body = (
      <p className="text-sm text-muted">
        {reach.status === "off"
          ? t("send.off", { computer, when: format.dateTime(new Date(reach.since), "full") })
          : reach.status === "unlisted"
            ? t.rich("send.unlisted", { computer, strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })
            : reach.status === "unavailable"
              ? t("send.unavailable", { computer })
              : reach.status === "connecting"
                ? t("send.connecting", { computer })
              : t("send.checking", { computer })}
      </p>
    );
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-4">
      <div className="flex flex-col items-stretch gap-3 rounded-2xl border border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">{body}</div>
    </div>
  );
}

function StatusDot({ reach }: { reach: ComputerReach }) {
  const t = useTranslations("code.syncedCode");
  const on = reach.status === "on" || reach.status === "connecting";
  return (
    <span
      role="img"
      aria-label={on ? t("computerOn") : t("computerOff")}
      className={`size-2 shrink-0 rounded-full ${on ? "bg-green-500" : "bg-border"}`}
    />
  );
}

/** Signed in, nothing synced yet: where Code sessions come from. */
function Empty({ onPairByLink, cloud }: { onPairByLink?: () => void; cloud?: ReactNode }) {
  const t = useTranslations("code.syncedCode");
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-4 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-surface">
        <CodeIcon size={24} />
      </span>
      <h1 className="text-xl font-semibold tracking-tight">{t("empty.title")}</h1>
      <p className="text-sm leading-6 text-muted">{t("empty.body")}</p>
      <div className="flex w-full flex-col items-center gap-2 pt-2 sm:w-auto sm:flex-row">
        {DOWNLOAD_URL && (
          <Link
            href="/download"
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-6 text-sm font-medium text-accent-foreground hover:opacity-90 sm:w-auto"
          >
            <MonitorIcon size={16} />
            {t("empty.download")}
          </Link>
        )}
        {onPairByLink && (
          <button type="button" onClick={onPairByLink} className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-border px-6 text-sm hover:bg-hover sm:w-auto">
            {t("empty.pairByLink")}
          </button>
        )}
        {cloud}
      </div>
    </div>
  );
}

/**
 * **New cloud computer** and its dialog. The dialog stays mounted once opened, so closing it keeps the run's link;
 * the screen says so.
 */
function CloudEntry() {
  const t = useTranslations("code.cloudComputer");
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
        className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-border px-5 text-sm hover:bg-hover sm:w-auto"
      >
        {t("open")}
      </button>
      {opened && (
        <Modal open={open} onClose={() => setOpen(false)} title={t("title")} className="w-[min(36rem,calc(100vw-2rem))]">
          <div className="overflow-y-auto px-6 pt-2 pb-6 text-left">
            <CloudComputer />
          </div>
        </Modal>
      )}
    </>
  );
}

/** The account's computers, read again every minute while the page is visible (to see one come on or go off). */
function useComputerList(relayOffered: boolean): ComputerList {
  const [list, setList] = useState<ComputerList>({ status: "loading" });
  useEffect(() => {
    if (!relayOffered) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/account/computers", { cache: "no-store", signal: AbortSignal.timeout(15_000) })
        .then(async (r): Promise<ComputerList> => {
          if (!r.ok) return { status: "failed" };
          const v = (await r.json()) as { computers: ListedComputer[]; relay: boolean };
          return { status: "ready", computers: v.computers, relay: v.relay };
        })
        .catch((): ComputerList => ({ status: "failed" }))
        .then((next) => live && setList(next));
    };
    load();
    const id = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", load);
    };
  }, [relayOffered]);
  return list;
}
