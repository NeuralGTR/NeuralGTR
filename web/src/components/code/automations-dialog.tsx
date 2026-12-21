"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { describeSchedule, MAX_RUNS_PER_DAY, MIN_INTERVAL_MINUTES, type Automation, type AutomationInput, type Schedule } from "@/lib/agent/automations";
import { deleteAutomation, runAutomation, saveAutomation, useCodeState, type RunContext } from "@/lib/agent/sessions";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { modesFor } from "@/lib/managed-policy";
import { input, secondaryBtn, Switch } from "@/components/chat/settings-controls";
import { Modal } from "@/components/ui/modal";
import { useModeText } from "@/hooks/use-mode-text";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

type Draft = { id?: string; name: string; prompt: string; command: string; mode: AutomationInput["mode"]; schedule: Schedule; enabled: boolean; worktree: boolean };
const blank = (): Draft => ({ name: "", prompt: "", command: "", mode: "auto-edit", schedule: { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }, enabled: true, worktree: false });
const draftOf = (a: Automation): Draft => ({ id: a.id, name: a.name, prompt: a.prompt, command: a.command ?? "", mode: a.mode, schedule: a.schedule, enabled: a.enabled, worktree: a.worktree === true });


/**
 * A project's automations (docs/product/code.md#automations): prompts the agent runs on a schedule, on this
 * computer, while no one watches. `ctx` is the project with the model picked now; a new or edited automation keeps it.
 */
export function AutomationsDialog({ open, onClose, ctx, onOpenSession }: { open: boolean; onClose: () => void; ctx: RunContext | null; onOpenSession: (id: string) => void }) {
  const t = useTranslations("code.automationsDialog");
  const modeText = useModeText();
  const format = useFormatter();
  const when = (at: number) => format.dateTime(new Date(at), "weekdayTime");
  const lastRunLine = (a: Automation): string => {
    const r = a.lastRun;
    if (!r) return t("lastRunLine.never");
    return t("lastRunLine.line", { status: r.status, when: when(r.at), note: r.note || "none" });
  };
  const { policy } = useManagedPolicy();
  const all = useCodeState().automations;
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
    if (await act(() => saveAutomation({ ...draft, ctx: was?.ctx ?? ctx }))) setDraft(null);
  };
  const s = draft?.schedule;

  return (
    <Modal open={open} onClose={onClose} title={ctx ? t("automationsIn", { name: ctx.project.name }) : t("automations")} className="w-[min(36rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6">
        <p className="text-sm leading-5 text-muted">
          {t("theAgentRunsThese", { maxRunsPerDay: MAX_RUNS_PER_DAY })}
        </p>
        {!ctx && <p className="text-sm text-danger">{t("pickAModelFirst")}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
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
            <div className="flex flex-col gap-1">
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("command")}
                <textarea
                  className={`${input} min-h-11 font-mono text-[13px]`}
                  rows={1}
                  spellCheck={false}
                  value={draft.command}
                  onChange={(e) => setDraft({ ...draft, command: e.target.value })}
                  placeholder={t("commandExample")}
                />
              </label>
              <p className="text-xs leading-4 text-muted">{t("commandHint")}</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                {t("when")}
                <select
                  className={input}
                  value={s?.kind}
                  onChange={(e) =>
                    setDraft({ ...draft, schedule: e.target.value === "every" ? { kind: "every", minutes: 60 } : { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] } })
                  }
                >
                  <option value="daily">{t("atATimeOf")}</option>
                  <option value="every">{t("everySoManyMinutes")}</option>
                </select>
              </label>
              {s?.kind === "every" ? (
                <label className="flex flex-col gap-1 text-sm font-medium sm:w-36">
                  {t("minutes")}
                  <input
                    type="number"
                    min={MIN_INTERVAL_MINUTES}
                    step={15}
                    className={input}
                    value={s.minutes}
                    onChange={(e) => setDraft({ ...draft, schedule: { kind: "every", minutes: Number(e.target.value) } })}
                  />
                </label>
              ) : s ? (
                <label className="flex flex-col gap-1 text-sm font-medium sm:w-36">
                  {t("time")}
                  <input type="time" className={input} value={s.time} onChange={(e) => setDraft({ ...draft, schedule: { ...s, time: e.target.value } })} />
                </label>
              ) : null}
            </div>
            {s?.kind === "daily" && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("days")}>
                {DAYS.map((d, i) => {
                  const on = s.days.includes(i);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setDraft({ ...draft, schedule: { ...s, days: on ? s.days.filter((x) => x !== i) : [...s.days, i].sort() } })}
                      className={`min-h-10 min-w-12 rounded-full border px-3 text-sm ${on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-hover"}`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            )}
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
            {ctx && <p className="text-xs text-muted">{t("runsWith", { model: ctx.model })}{ctx.modelInfo?.provider ? ` (${ctx.modelInfo.provider.label})` : ""}{t("theModelPickedNow")}</p>}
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
            {list.length === 0 && <p className="text-sm text-muted">{t("noAutomationsInThis")}</p>}
            <ul className="flex flex-col divide-y divide-border">
              {list.map((a) => (
                <li key={a.id} className="flex flex-col gap-2 py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium">{a.name}</p>
                      <p className="text-sm text-muted">
                        {describeSchedule(a.schedule)}
                        {a.enabled && a.nextAt ? t("next", { when: when(a.nextAt) }) : a.enabled ? "" : t("off")}
                        {a.worktree ? t("ownWorktree") : ""}
                      </p>
                      {a.command && <p className="mt-0.5 truncate font-mono text-xs text-muted">$ {a.command}</p>}
                      <p className="mt-0.5 text-xs break-words text-muted">{lastRunLine(a)}</p>
                    </div>
                    <Switch
                      checked={a.enabled}
                      label={t("on", { name: a.name })}
                      onChange={(enabled) => void act(() => saveAutomation({ ...draftOf(a), ctx: a.ctx, enabled }))}
                    />
                  </div>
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
                    {a.lastRun?.sessionId && (
                      <button type="button" className={secondaryBtn} onClick={() => onOpenSession(a.lastRun!.sessionId!)}>
                        {t("lastRun")}
                      </button>
                    )}
                    <button type="button" className={secondaryBtn} onClick={() => setDraft(draftOf(a))}>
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
              <button type="button" className={primaryBtn} disabled={!ctx} onClick={() => setDraft(blank())}>
                {t("newAutomation")}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
