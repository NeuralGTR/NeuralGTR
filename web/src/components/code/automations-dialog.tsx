"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { describeSchedule, MAX_RUNS_PER_DAY, MIN_INTERVAL_MINUTES, scriptLine, type Automation, type AutomationInput, type EventList, type Schedule } from "@/lib/agent/automations";
import { deleteAutomation, loadMcpServers, runAutomation, saveAutomation, useCodeState, type RunContext } from "@/lib/agent/sessions";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { modesFor } from "@/lib/managed-policy";
import { input, secondaryBtn, Switch } from "@/components/chat/settings-controls";
import { BoltIcon, ClockIcon, CodeIcon, FileIcon, RefreshIcon, SparkleIcon, TerminalIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import { useModeText } from "@/hooks/use-mode-text";

import { Choices, NextRuns, RunHistory } from "./automation-fields";

/** Sunday to Saturday, for their names. */
const DAYS = [0, 1, 2, 3, 4, 5, 6].map((d) => new Date(Date.UTC(2026, 10, 1 + d)));
const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

/** What went wrong is said above the form, which may be scrolled past it. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

type First = "nothing" | "command" | "script";
type Draft = { id?: string; name: string; prompt: string; first: First; command: string; script: string; mode: AutomationInput["mode"]; schedule: Schedule; enabled: boolean; worktree: boolean };
const blank = (): Draft => ({ name: "", prompt: "", first: "nothing", command: "", script: "", mode: "auto-edit", schedule: { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }, enabled: true, worktree: false });
const draftOf = (a: Automation): Draft => ({ id: a.id, name: a.name, prompt: a.prompt, first: a.script ? "script" : a.command ? "command" : "nothing", command: a.command ?? "", script: a.script ?? "", mode: a.mode, schedule: a.schedule, enabled: a.enabled, worktree: a.worktree === true });
/** What is saved: only the chosen one of the command and the script. */
const inputOf = ({ first, ...d }: Draft): Omit<AutomationInput, "ctx"> => ({ ...d, command: first === "command" ? d.command : undefined, script: first === "script" ? d.script : undefined });

const SCHEDULES: Record<Schedule["kind"], () => Schedule> = {
  daily: () => ({ kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }),
  every: () => ({ kind: "every", minutes: 60 }),
  cron: () => ({ kind: "cron", expression: "0 9 * * 1-5", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }),
  event: () => ({ kind: "event", server: "", on: "resource", uri: "" }),
};

/** The names of the MCP servers this project gets, to pick one whose events start an automation. */
function useServerNames(project: string | undefined): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (!project) return;
    let gone = false;
    void loadMcpServers(project).then(
      (r) => !gone && setNames([...new Set([...r.user, ...(r.project?.servers ?? [])].map((s) => s.name))]),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [project]);
  return names;
}

/**
 * A project's automations (docs/product/code.md#automations): prompts the agent runs on a schedule, on this
 * computer, while no one watches. `ctx` is the project with the model picked now; a new or edited automation keeps it.
 */
export function AutomationsDialog({ open, onClose, ctx, modelName, onOpenSession }: { open: boolean; onClose: () => void; ctx: RunContext | null; modelName: (id: string) => string; onOpenSession: (id: string) => void }) {
  const t = useTranslations("code.automationsDialog");
  const modeText = useModeText();
  const format = useFormatter();
  const when = (at: number) => format.dateTime(new Date(at), "weekdayTime");
  const { policy } = useManagedPolicy();
  const { automations: all, sessions, loaded } = useCodeState();
  const list = ctx ? all.filter((a) => a.ctx.project.id === ctx.project.id) : [];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (work: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!draft || !ctx) return;
    const was = list.find((a) => a.id === draft.id);
    // An edited automation keeps the model it was made with unless it's gone; a new one takes the one picked now.
    if (await act(() => saveAutomation({ ...inputOf(draft), ctx: was?.ctx ?? ctx }))) setDraft(null);
  };
  const s = draft?.schedule;
  const setSchedule = (schedule: Schedule) => draft && setDraft({ ...draft, schedule });
  // The time the preview counts from: read again each minute while the form is open.
  const [now, setNow] = useState(() => Date.now());
  const editing = !!draft;
  useEffect(() => {
    if (!editing) return;
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [editing]);
  const edit = (d: Draft) => (setNow(Date.now()), setDraft(d));
  const servers = useServerNames(s?.kind === "event" ? ctx?.project.id : undefined);

  return (
    <Modal open={open} onClose={onClose} title={ctx ? t("automationsIn", { name: ctx.project.name }) : t("automations")} className="w-[min(36rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6">
        <p className="text-sm leading-5 text-muted">
          {t("theAgentRunsThese", { maxRunsPerDay: MAX_RUNS_PER_DAY })}
        </p>
        {!ctx && <p className="text-sm text-danger">{t("pickAModelFirst")}</p>}
        {error && (
          <p ref={intoView} role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        {draft ? (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("name")}
              <input data-autofocus className={input} value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={t("nightlyTests")} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("whatTheAgentDoes")}
              <textarea
                className={`${input} min-h-28`}
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
                placeholder={t("runTheTestsIf")}
              />
            </label>
            <Choices
              label={t("runFirst")}
              value={draft.first}
              onChange={(first) => setDraft({ ...draft, first })}
              options={[
                { id: "nothing", icon: <SparkleIcon size={14} />, title: t("nothing"), hint: t("firstHints.nothing") },
                { id: "command", icon: <TerminalIcon size={14} />, title: t("aCommand"), hint: t("firstHints.command") },
                { id: "script", icon: <FileIcon size={14} />, title: t("aScript"), hint: t("firstHints.script") },
              ]}
            />
            {draft.first === "command" && (
              <div className="flex flex-col gap-1">
                <textarea
                  aria-label={t("command")}
                  className={`${input} min-h-11 font-mono text-[13px]`}
                  rows={1}
                  spellCheck={false}
                  value={draft.command}
                  onChange={(e) => setDraft({ ...draft, command: e.target.value })}
                  placeholder={t("commandExample")}
                />
                <p className="text-xs leading-4 text-muted">{t("commandHint")}</p>
              </div>
            )}
            {draft.first === "script" && (
              <div className="flex flex-col gap-1">
                <input
                  aria-label={t("script")}
                  className={`${input} font-mono text-[13px]`}
                  spellCheck={false}
                  value={draft.script}
                  onChange={(e) => setDraft({ ...draft, script: e.target.value })}
                  placeholder={t("scriptExample")}
                />
                <p className="text-xs leading-4 text-muted">{t("scriptHint")}</p>
              </div>
            )}
            <Choices
              label={t("when")}
              value={draft.schedule.kind}
              onChange={(kind) => kind !== draft.schedule.kind && setSchedule(SCHEDULES[kind]())}
              options={[
                { id: "daily", icon: <ClockIcon size={14} />, title: t("atATimeOf"), hint: t("whenHints.daily") },
                { id: "every", icon: <RefreshIcon size={14} />, title: t("everySoManyMinutes"), hint: t("whenHints.every", { count: MIN_INTERVAL_MINUTES }) },
                { id: "cron", icon: <CodeIcon size={14} />, title: t("cronSchedule"), hint: t("whenHints.cron") },
                { id: "event", icon: <BoltIcon size={14} />, title: t("onAnEvent"), hint: t("whenHints.event") },
              ]}
            />
              {s?.kind === "every" ? (
                <label className="flex flex-col gap-1 text-sm font-medium sm:w-36">
                  {t("minutes")}
                  <input
                    type="number"
                    min={MIN_INTERVAL_MINUTES}
                    step={15}
                    className={input}
                    value={s.minutes}
                    onChange={(e) => setSchedule({ kind: "every", minutes: Number(e.target.value) })}
                  />
                </label>
              ) : s?.kind === "daily" ? (
                <label className="flex flex-col gap-1 text-sm font-medium sm:w-36">
                  {t("time")}
                  <input type="time" className={input} value={s.time} onChange={(e) => setSchedule({ ...s, time: e.target.value })} />
                </label>
              ) : null}
            {s?.kind === "cron" && (
              <div className="flex flex-col gap-1">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                    {t("cronExpression")}
                    <input className={`${input} font-mono text-[13px]`} spellCheck={false} value={s.expression} onChange={(e) => setSchedule({ ...s, expression: e.target.value })} />
                  </label>
                  <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                    {t("timeZone")}
                    <input className={input} spellCheck={false} list="automation-time-zones" value={s.timeZone} onChange={(e) => setSchedule({ ...s, timeZone: e.target.value })} />
                  </label>
                </div>
                <datalist id="automation-time-zones">
                  {["UTC", ...Intl.supportedValuesOf("timeZone")].map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
                <p className="text-xs leading-4 text-muted">{t("cronHint")}</p>
              </div>
            )}
            {s?.kind === "event" && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                    {t("server")}
                    <input className={input} spellCheck={false} list="automation-servers" value={s.server} onChange={(e) => setSchedule({ ...s, server: e.target.value })} />
                  </label>
                  <datalist id="automation-servers">
                    {servers.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                  <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                    {t("whatChanges")}
                    <select
                      className={input}
                      value={s.on}
                      onChange={(e) => setSchedule(e.target.value === "resource" ? { kind: "event", server: s.server, on: "resource", uri: "" } : { kind: "event", server: s.server, on: e.target.value as EventList })}
                    >
                      <option value="resource">{t("oneResource")}</option>
                      <option value="resources">{t("resourceList")}</option>
                      <option value="tools">{t("toolList")}</option>
                      <option value="prompts">{t("promptList")}</option>
                    </select>
                  </label>
                </div>
                {s.on === "resource" && (
                  <label className="flex flex-col gap-1 text-sm font-medium">
                    {t("resourceAddress")}
                    <input className={`${input} font-mono text-[13px]`} spellCheck={false} value={s.uri} onChange={(e) => setSchedule({ ...s, uri: e.target.value })} />
                  </label>
                )}
                <p className="text-xs leading-4 text-muted">{t("eventHint")}</p>
              </div>
            )}
            {s?.kind === "daily" && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("days")}>
                {DAYS.map((d, i) => {
                  const on = s.days.includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setSchedule({ ...s, days: on ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })}
                      className={`min-h-10 min-w-12 rounded-full border px-3 text-sm ${on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-hover"}`}
                    >
                      {format.dateTime(d, { weekday: "short", timeZone: "UTC" })}
                    </button>
                  );
                })}
              </div>
            )}
            <NextRuns schedule={draft.schedule} now={now} />
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("mode")}
              <select className={input} value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Draft["mode"] })}>
                {modesFor(policy).filter((m) => m.id !== "plan").map((m) => (
                  <option key={m.id} value={m.id}>
                    {modeText[m.id].label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{t("inItsOwnWorktree")}</p>
                <p className="text-xs leading-4 text-muted">
                  {t("eachRunWorksIn")}
                </p>
              </div>
              <Switch checked={draft.worktree} label={t("inItsOwnWorktree")} onChange={(worktree) => setDraft({ ...draft, worktree })} />
            </div>
            {ctx && <p className="text-xs text-muted">{t("runsWith", { model: modelName(ctx.model) })}{ctx.modelInfo?.provider ? ` (${ctx.modelInfo.provider.label})` : ""}{t("theModelPickedNow")}</p>}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button type="button" className={secondaryBtn} onClick={() => (setDraft(null), setError(null))}>
                {t("cancel")}
              </button>
              <button type="button" className={primaryBtn} disabled={busy || !ctx} onClick={() => void save()}>
                {draft.id ? t("save") : t("addAutomation")}
              </button>
            </div>
          </div>
        ) : (
          <>
            {!loaded ? (
              <p className="animate-pulse text-sm text-muted">{t("loading")}</p>
            ) : (
              list.length === 0 && (
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-6 py-8 text-center">
                  <ClockIcon size={22} className="text-muted" />
                  <p className="text-sm font-medium">{t("noAutomationsInThis")}</p>
                  <p className="max-w-sm text-xs leading-5 text-muted">{t("emptyHint")}</p>
                </div>
              )
            )}
            <ul className="flex flex-col divide-y divide-border">
              {list.map((a) => (
                <li key={a.id} className="flex flex-col gap-2 py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium">{a.name}</p>
                      <p className="text-sm text-muted">
                        {describeSchedule(a.schedule)}
                        {a.enabled && a.nextAt ? t("next", { when: when(a.nextAt) }) : a.enabled ? (a.listening?.ok ? t("listening") : "") : t("off")}
                        {a.worktree ? t("ownWorktree") : ""}
                      </p>
                      {a.enabled && a.listening?.error && <p className="mt-0.5 text-xs break-words text-danger">{t("notListening", { error: a.listening.error })}</p>}
                      {a.script && <p className="mt-0.5 truncate font-mono text-xs text-muted">$ {scriptLine(a.script)}</p>}
                      {a.command && <p className="mt-0.5 truncate font-mono text-xs text-muted">$ {a.command}</p>}
                    </div>
                    <Switch
                      checked={a.enabled}
                      label={t("on", { name: a.name })}
                      onChange={(enabled) => void act(() => saveAutomation({ ...inputOf(draftOf(a)), ctx: a.ctx, enabled }))}
                    />
                  </div>
                  <RunHistory automation={a} kept={(id) => !!sessions[id]} onOpen={onOpenSession} />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const id = await runAutomation(a.id);
                          if (id) onOpenSession(id);
                        })
                      }
                    >
                      {t("runNow")}
                    </button>
                    <button type="button" className={secondaryBtn} onClick={() => edit(draftOf(a))}>
                      {t("edit")}
                    </button>
                    <button
                      type="button"
                      className={`${secondaryBtn} text-danger`}
                      onClick={() => window.confirm(t("confirmDelete", { name: a.name })) && void act(() => deleteAutomation(a.id))}
                    >
                      {t("delete")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div>
              <button type="button" className={primaryBtn} disabled={!ctx} onClick={() => edit(blank())}>
                {t("newAutomation")}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
