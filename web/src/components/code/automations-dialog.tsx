"use client";

import { useState } from "react";

import { describeSchedule, MAX_RUNS_PER_DAY, MIN_INTERVAL_MINUTES, type Automation, type AutomationInput, type Schedule } from "@/lib/agent/automations";
import { deleteAutomation, runAutomation, saveAutomation, useCodeState, type RunContext } from "@/lib/agent/sessions";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { modesFor } from "@/lib/managed-policy";
import { input, secondaryBtn, Switch } from "@/components/chat/settings-controls";
import { Modal } from "@/components/ui/modal";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

type Draft = { id?: string; name: string; prompt: string; mode: AutomationInput["mode"]; schedule: Schedule; enabled: boolean; worktree: boolean };
const blank = (): Draft => ({ name: "", prompt: "", mode: "auto-edit", schedule: { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }, enabled: true, worktree: false });
const draftOf = (a: Automation): Draft => ({ id: a.id, name: a.name, prompt: a.prompt, mode: a.mode, schedule: a.schedule, enabled: a.enabled, worktree: a.worktree === true });

const when = (at: number) => new Date(at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

function lastRunLine(a: Automation): string {
  const r = a.lastRun;
  if (!r) return "Hasn't run yet";
  const word = { started: "Running since", done: "Ran", failed: "Failed", skipped: "Skipped" }[r.status];
  return `${word} ${when(r.at)}${r.note ? `: ${r.note}` : ""}`;
}

/**
 * A project's automations (docs/product/desktop.md#automations): prompts the agent runs on a schedule, on this
 * computer, while no one watches. `ctx` is the project with the model picked now; a new or edited automation keeps it.
 */
export function AutomationsDialog({ open, onClose, ctx, onOpenSession }: { open: boolean; onClose: () => void; ctx: RunContext | null; onOpenSession: (id: string) => void }) {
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
    <Modal open={open} onClose={onClose} title={ctx ? `Automations in ${ctx.project.name}` : "Automations"} className="w-[min(36rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6">
        <p className="text-sm leading-5 text-muted">
          The agent runs these prompts in this project on a schedule, on this computer, while NeuralGTR is open (with no window, it
          stays in the menu bar or tray). No one is there to answer, so calls that would ask you are refused, and computer access is
          off. Each run uses your model&apos;s tokens; one automation runs at most {MAX_RUNS_PER_DAY} times a day.
        </p>
        {!ctx && <p className="text-sm text-danger">Pick a model first: an automation runs with the model picked when you make it.</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        {draft ? (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Name
              <input data-autofocus className={input} value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Nightly tests" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              What the agent does each run
              <textarea
                className={`${input} min-h-28`}
                value={draft.prompt}
                onChange={(e) => setDraft({ ...draft, prompt: e.target.value })}
                placeholder="Run the tests. If any fail, find out why and fix them, then say what you changed."
              />
            </label>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="flex flex-1 flex-col gap-1 text-sm font-medium">
                When
                <select
                  className={input}
                  value={s?.kind}
                  onChange={(e) =>
                    setDraft({ ...draft, schedule: e.target.value === "every" ? { kind: "every", minutes: 60 } : { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] } })
                  }
                >
                  <option value="daily">At a time of day</option>
                  <option value="every">Every so many minutes</option>
                </select>
              </label>
              {s?.kind === "every" ? (
                <label className="flex flex-col gap-1 text-sm font-medium sm:w-36">
                  Minutes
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
                  Time
                  <input type="time" className={input} value={s.time} onChange={(e) => setDraft({ ...draft, schedule: { ...s, time: e.target.value } })} />
                </label>
              ) : null}
            </div>
            {s?.kind === "daily" && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days">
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
              Mode
              <select className={input} value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Draft["mode"] })}>
                {modesFor(policy).filter((m) => m.id !== "plan").map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">In its own worktree</p>
                <p className="text-xs leading-4 text-muted">
                  Each run works in a fresh git checkout, so the project folder isn&apos;t touched. Its changes are committed on a new branch for
                  you to review and merge, and the run is archived. Needs a git repository.
                </p>
              </div>
              <Switch checked={draft.worktree} label="In its own worktree" onChange={(worktree) => setDraft({ ...draft, worktree })} />
            </div>
            {ctx && <p className="text-xs text-muted">Runs with {ctx.model}{ctx.modelInfo?.provider ? ` (${ctx.modelInfo.provider.label})` : ""}, the model picked now.</p>}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button type="button" className={secondaryBtn} onClick={() => (setDraft(null), setError(null))}>
                Cancel
              </button>
              <button type="button" className={primaryBtn} disabled={busy || !ctx} onClick={() => void save()}>
                {draft.id ? "Save" : "Add automation"}
              </button>
            </div>
          </div>
        ) : (
          <>
            {list.length === 0 && <p className="text-sm text-muted">No automations in this project yet.</p>}
            <ul className="flex flex-col divide-y divide-border">
              {list.map((a) => (
                <li key={a.id} className="flex flex-col gap-2 py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium">{a.name}</p>
                      <p className="text-sm text-muted">
                        {describeSchedule(a.schedule)}
                        {a.enabled && a.nextAt ? ` · next ${when(a.nextAt)}` : a.enabled ? "" : " · off"}
                        {a.worktree ? " · own worktree" : ""}
                      </p>
                      <p className="mt-0.5 text-xs break-words text-muted">{lastRunLine(a)}</p>
                    </div>
                    <Switch
                      checked={a.enabled}
                      label={`${a.name} on`}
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
                      Run now
                    </button>
                    {a.lastRun?.sessionId && (
                      <button type="button" className={secondaryBtn} onClick={() => onOpenSession(a.lastRun!.sessionId!)}>
                        Last run
                      </button>
                    )}
                    <button type="button" className={secondaryBtn} onClick={() => setDraft(draftOf(a))}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className={`${secondaryBtn} text-danger`}
                      onClick={() => window.confirm(`Delete the automation “${a.name}”? Sessions it ran stay.`) && void act(() => deleteAutomation(a.id))}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div>
              <button type="button" className={primaryBtn} disabled={!ctx} onClick={() => setDraft(blank())}>
                New automation
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
