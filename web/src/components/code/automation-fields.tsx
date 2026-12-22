"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { AlertIcon, CheckIcon, ChevronDownIcon, ClockIcon, ForwardIcon } from "@/components/ui/icons";
import { checkSchedule, describeSchedule, EVENT_QUIET_MS, MIN_INTERVAL_MINUTES, nextRuns, type Automation, type AutomationRun, type Schedule } from "@/lib/agent/automations";

/** One of a few choices as cards with an icon and a line on what each does; two a row, also on phones. */
export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; icon: ReactNode; title: string; hint: string }[]; onChange: (id: T) => void }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className={`grid grid-cols-2 gap-2 ${options.length === 3 ? "sm:grid-cols-3" : ""}`}>
        {options.map((o) => (
          <label
            key={o.id}
            className="flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-xl border border-border p-3 hover:bg-hover has-checked:border-accent has-checked:bg-accent-soft/40 has-focus-visible:ring-2 has-focus-visible:ring-accent"
          >
            <input type="radio" className="sr-only" name={label} checked={value === o.id} onChange={() => onChange(o.id)} />
            <span className="flex items-center gap-2 text-sm font-medium">
              <span className="shrink-0 text-muted">{o.icon}</span>
              {o.title}
            </span>
            <span className="text-xs leading-4 text-muted">{o.hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const SHOWN = 3;

/** What a schedule means, before saving: its next runs in the user's own time, when an event starts it, or what is wrong with it. */
export function NextRuns({ schedule, now }: { schedule: Schedule; now: number }) {
  const t = useTranslations("code.automationsDialog");
  const format = useFormatter();
  let good: Schedule | null = null;
  let error = "";
  try {
    good = checkSchedule(schedule);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (!good)
    return (
      <p role="status" className="flex items-start gap-2 rounded-xl bg-surface px-3 py-2.5 text-xs leading-5 text-muted">
        <AlertIcon size={14} className="mt-0.5 shrink-0 text-[#d97706]" /> {error}
      </p>
    );
  const runs = nextRuns(good, now, SHOWN);
  return (
    <div role="status" className="rounded-xl bg-surface px-3 py-2.5 text-sm">
      <p className="font-medium break-words">{describeSchedule(good)}</p>
      {good.kind === "event" ? (
        <p className="mt-0.5 text-xs leading-5 text-muted">{t("eventPreview", { seconds: EVENT_QUIET_MS / 1000, minutes: MIN_INTERVAL_MINUTES })}</p>
      ) : (
        <>
          <p className="mt-1.5 text-xs text-muted">{t("nextRuns")}</p>
          <ol className="mt-0.5 flex flex-col gap-0.5">
            {runs.map((at) => (
              <li key={at} className="flex items-center gap-2">
                <ClockIcon size={12} className="shrink-0 text-muted" />
                {format.dateTime(new Date(at), { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function RunIcon({ status }: { status: AutomationRun["status"] }) {
  if (status === "started") return <span className="size-2.5 animate-pulse rounded-full bg-accent" />;
  if (status === "done") return <CheckIcon size={14} className="text-[#16a34a]" />;
  if (status === "failed") return <AlertIcon size={14} className="text-danger" />;
  return <ForwardIcon size={14} className="text-muted" />;
}

/** An automation's latest runs, newest first: how each ended and why, its branch, and **Open** while its session is kept. */
export function RunHistory({ automation, kept, onOpen }: { automation: Automation; kept: (sessionId: string) => boolean; onOpen: (sessionId: string) => void }) {
  const t = useTranslations("code.automationsDialog");
  const format = useFormatter();
  const [open, setOpen] = useState(false);
  // One made before the history was kept has only its last run.
  const runs = automation.history ?? (automation.lastRun ? [automation.lastRun] : []);
  if (!runs.length) return <p className="text-xs text-muted">{t("noRunsYet")}</p>;
  return (
    <div className="rounded-xl border border-border">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-10 w-full items-center gap-2 px-3 py-1.5 text-left text-xs">
        <span className="flex size-3.5 shrink-0 items-center justify-center">
          <RunIcon status={runs[0].status} />
        </span>
        <span className="min-w-0 flex-1 truncate text-muted">{t("lastRunShort", { status: runs[0].status, when: format.dateTime(new Date(runs[0].at), "full") })}</span>
        <span className="shrink-0">{t("history", { count: runs.length })}</span>
        <ChevronDownIcon size={12} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ol className="max-h-64 divide-y divide-border overflow-y-auto border-t border-border">
          {runs.map((r) => (
            <li key={r.at} className="flex items-start gap-2 px-3 py-2 text-xs">
              <span className="mt-px flex size-3.5 shrink-0 items-center justify-center">
                <RunIcon status={r.status} />
              </span>
              <div className="min-w-0 flex-1">
                <p>
                  {t("runStatus", { status: r.status })} <span className="text-muted">· {format.dateTime(new Date(r.at), "full")}</span>
                </p>
                {r.note && <p className={`break-words ${r.status === "failed" ? "text-danger" : "text-muted"}`}>{r.note}</p>}
                {r.branch && <p className="truncate font-mono text-muted">{r.branch}</p>}
              </div>
              {r.sessionId && kept(r.sessionId) && (
                <button type="button" onClick={() => onOpen(r.sessionId!)} aria-label={t("openRun", { when: format.dateTime(new Date(r.at), "full") })} className="-my-1 min-h-9 shrink-0 rounded-full px-2.5 hover:bg-hover sm:min-h-7">
                  {t("open")}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
