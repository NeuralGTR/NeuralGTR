"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { DesktopSignIn } from "@/components/account/desktop-sign-in";
import { Modal } from "@/components/ui/modal";
import { useDesktopAccount } from "@/hooks/use-desktop-account";
import type { Schedules } from "@/hooks/use-schedules";
import type { ModelInfo } from "@/lib/chat/api-client";
import { createId } from "@/lib/chat/conversation-store";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { deviceConnections } from "@/lib/models/device-providers";
import type { ModelOptions } from "@/lib/models/model-options";
import { modelTitle } from "@/lib/models/model-strengths";
import { createSchedule, deleteSchedule, pauseSchedule, runScheduleNow } from "@/lib/schedules/client";
import { schedulesOf } from "@/lib/schedules/schedules-machine";
import {
  describeCadence,
  MAX_EVERY_HOURS,
  MAX_PROMPT_CHARS,
  MIN_EVERY_HOURS,
  type Cadence,
  type Schedule,
} from "@/lib/schedules/schedules";

interface SchedulesDialogProps {
  open: boolean;
  onClose: () => void;
  schedules: Schedules;
  /** NeuralGTR Desktop with no account to show: the dialog offers signing in (or says the service isn't answering) instead of the list. */
  signedOut?: boolean;
  models: ModelInfo[];
  /** The user's per-model options: their aliases name the models here as everywhere else. */
  modelOptions?: Record<string, ModelOptions>;
  /** The model chats use now: the form starts on it. */
  defaultModel: string;
  /** Chats that exist in this browser (a schedule's chat appears with its first run). */
  chatIds: ReadonlySet<string>;
  onOpenChat: (id: string) => void;
}

const input =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-muted";
const small = "rounded-full px-3 py-1.5 text-xs font-medium hover:bg-hover disabled:opacity-40";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** One request from this dialog: none, one running (which row), or the last one failed. */
type Action = { status: "idle" } | { status: "busy"; key: string } | { status: "failed"; error: string };

/** Scheduled chats (docs/product/web.md#scheduled-chats): the account's schedules and a form for a new one. */
export function SchedulesDialog(props: SchedulesDialogProps) {
  const t = useTranslations("chat.schedulesDialog");
  return (
    <Modal open={props.open} onClose={props.onClose} title={t("scheduledChats")} className="w-[min(36rem,calc(100vw-2rem))]">
      {props.open && (props.signedOut ? <SignInFirst /> : <SchedulesBody {...props} />)}
    </Modal>
  );
}

/** Scheduled chats run on the account's server, so they keep going while the computer is off: sign in first. */
function SignInFirst() {
  const t = useTranslations("chat.schedulesDialog");
  const desktop = useDesktopAccount();
  const [signingIn, setSigningIn] = useState(false);
  // Signed in, but the service didn't say who (the account menu says so too): another sign-in wouldn't help.
  if (desktop.account?.status === "signed-in") {
    return (
      <p role="status" className="px-6 pt-2 pb-6 text-sm leading-6 text-muted">
        {t("serviceUnavailable", { host: new URL(desktop.account.server).host })}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4 px-6 pt-2 pb-6">
      <p className="text-sm leading-6 text-muted">
        {t("askTheSameThing")}
      </p>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            if (desktop.account?.server && desktop.account.status === "signed-out") void desktop.signIn();
            setSigningIn(true);
          }}
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:opacity-90"
        >
          {t("signIn")}
        </button>
      </div>
      <DesktopSignIn open={signingIn} onClose={() => setSigningIn(false)} desktop={desktop} />
    </div>
  );
}

function SchedulesBody({ schedules, models, modelOptions, defaultModel, chatIds, onOpenChat, onClose }: SchedulesDialogProps) {
  const t = useTranslations("chat.schedulesDialog");
  const nameOf = (id: string) => modelTitle({ id }, modelOptions?.[id]?.alias);
  const [action, setAction] = useState<Action>({ status: "idle" });
  const [adding, setAdding] = useState(false);
  const list = schedulesOf(schedules.state);
  const limits = schedules.state.status === "ready" || schedules.state.status === "failed" ? schedules.state.limits : null;
  const busy = action.status === "busy";

  const act = async (key: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setAction({ status: "busy", key });
    try {
      await fn();
      setAction({ status: "idle" });
    } catch (e) {
      setAction({
        status: "failed",
        error: e instanceof Error ? e.message : String(e),
      });
    }
    schedules.refresh();
  };

  return (
    <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-5">
      <p className="text-sm text-muted">
        {t("aPromptThatRuns")}
      </p>
      {schedules.state.status === "failed" && (
        <p className="text-sm text-danger">{t("couldnTLoadYour", { error: schedules.state.error })}</p>
      )}
      {action.status === "failed" && <p className="text-sm text-danger">{action.error}</p>}

      {list.length > 0 && (
        <ul className="flex flex-col gap-2">
          {list.map((s) => (
            <ScheduleRow
              key={s.id}
              s={s}
              modelName={nameOf(s.model)}
              busy={busy}
              hasChat={chatIds.has(s.chatId)}
              onOpen={() => {
                onOpenChat(s.chatId);
                onClose();
              }}
              onRun={() => act(`run:${s.id}`, () => runScheduleNow(s.id))}
              onPause={() => act(`pause:${s.id}`, () => pauseSchedule(s.id, !s.paused))}
              onDelete={() => {
                if (window.confirm(t("confirmDelete", { title: s.title }))) void act(`delete:${s.id}`, () => deleteSchedule(s.id));
              }}
            />
          ))}
        </ul>
      )}
      {schedules.state.status === "loading" && <p className="text-sm text-muted">{t("loading")}</p>}

      {adding ? (
        <ScheduleForm
          models={models}
          nameOf={nameOf}
          defaultModel={defaultModel}
          busy={busy}
          onCancel={() => setAdding(false)}
          onSave={(input) =>
            void act("create", async () => {
              await createSchedule(input);
              setAdding(false);
            })
          }
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">
            {limits && t("upToSchedulesAnd", { schedules: limits.schedules, runsPerDay: limits.runsPerDay })}
          </span>
          <button
            type="button"
            onClick={() => setAdding(true)}
            disabled={!!limits && list.length >= limits.schedules}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40"
          >
            {t("newSchedule")}
          </button>
        </div>
      )}
    </div>
  );
}

function ScheduleRow(props: {
  s: Schedule;
  modelName: string;
  busy: boolean;
  hasChat: boolean;
  onOpen: () => void;
  onRun: () => void;
  onPause: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("chat.schedulesDialog");
  const { s } = props;
  const next = s.nextRunAt
    ? new Intl.DateTimeFormat(undefined, {
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
        day: "numeric",
      }).format(s.nextRunAt)
    : null;
  return (
    <li className="rounded-xl border border-border px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{s.title}</p>
          <p className="text-xs text-muted">
            {describeCadence(s.cadence)} ({s.tz}) · {props.modelName}
            {s.search ? t("searchesTheWeb") : ""}
          </p>
          <p className="text-xs text-muted">{s.paused ? t("paused") : next ? t("next", { next }) : ""}</p>
          {s.lastError && <p className="mt-1 text-xs text-danger">{s.lastError}</p>}
        </div>
      </div>
      <div className="mt-2 -ml-3 flex flex-wrap gap-1">
        {props.hasChat && (
          <button type="button" onClick={props.onOpen} className={small}>
            {t("openChat")}
          </button>
        )}
        <button type="button" onClick={props.onRun} disabled={props.busy || s.paused} className={small}>
          {t("runNow")}
        </button>
        <button type="button" onClick={props.onPause} disabled={props.busy} className={small}>
          {s.paused ? t("resume") : t("pause")}
        </button>
        <button type="button" onClick={props.onDelete} disabled={props.busy} className={`${small} text-danger`}>
          {t("delete")}
        </button>
      </div>
    </li>
  );
}

type Kind = Cadence["kind"];

function ScheduleForm(props: {
  models: ModelInfo[];
  nameOf: (id: string) => string;
  defaultModel: string;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: Parameters<typeof createSchedule>[0]) => void;
}) {
  const t = useTranslations("chat.schedulesDialog");
  // Keys kept only in this browser never reach the server outside a request, and the user's computer is reached only from
  // this browser (Local Anywhere), so neither's models can run on a schedule.
  const [models] = useState(() => {
    const device = new Set(deviceConnections().map((c) => c.id));
    return props.models.filter((m) => !m.research && !isAnywhereModel(m) && !(m.provider && device.has(m.provider.id)));
  });
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("daily");
  const [hour, setHour] = useState(8);
  const [weekday, setWeekday] = useState(1);
  const [every, setEvery] = useState(6);
  const [model, setModel] = useState(() => (models.some((m) => m.id === props.defaultModel) ? props.defaultModel : (models[0]?.id ?? "")));
  const [search, setSearch] = useState(true);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  const cadence: Cadence = kind === "hours" ? { kind, every } : kind === "weekly" ? { kind, hour, weekday } : { kind, hour };
  const save = () =>
    props.onSave({
      chatId: createId(),
      title: title.trim(),
      prompt: prompt.trim(),
      model,
      search,
      cadence,
      tz,
    });

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t("whatToAsk")}
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          data-autofocus
          rows={3}
          maxLength={MAX_PROMPT_CHARS}
          placeholder={t("eGTheMain")}
          className={`${input} resize-none`}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        {t.rich("nameOptional", { span: (chunks) => <span className="sr-only">{chunks}</span> })}
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("optionalTheChatS")} className={input} />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("howOften")}
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={input}>
            <option value="daily">{t("everyDay")}</option>
            <option value="weekdays">{t("weekdays")}</option>
            <option value="weekly">{t("onceAWeek")}</option>
            <option value="hours">{t("everyFewHours")}</option>
          </select>
        </label>
        {kind === "hours" ? (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("every")}
            <select value={every} onChange={(e) => setEvery(Number(e.target.value))} className={input}>
              {Array.from({ length: MAX_EVERY_HOURS - MIN_EVERY_HOURS + 1 }, (_, i) => i + MIN_EVERY_HOURS)
                .filter((n) => 24 % n === 0)
                .map((n) => (
                  <option key={n} value={n}>
                    {t("hours", { n })}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("at")}
            <select value={hour} onChange={(e) => setHour(Number(e.target.value))} className={input}>
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, "0")}:00
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "weekly" && (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("on")}
            <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} className={input}>
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t("model")}
          <select value={model} onChange={(e) => setModel(e.target.value)} className={input}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {props.nameOf(m.id)}
                {m.provider ? ` (${m.provider.label})` : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={search} onChange={(e) => setSearch(e.target.checked)} />
        {t("searchTheWebBefore")}
      </label>
      <p className="text-xs text-muted">{t("timesAreInYour", { tz })}</p>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={props.onCancel} className="rounded-full px-4 py-2 text-sm font-medium hover:bg-hover">
          {t("cancel")}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={props.busy || !prompt.trim() || !model}
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40"
        >
          {t("saveSchedule")}
        </button>
      </div>
    </div>
  );
}
