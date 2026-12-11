"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { contextMessages } from "@/lib/agent/handoff";
import { canMake, terminalHandoffBusy, terminalHandoffError, type TerminalHandoffEvent, type TerminalHandoffState } from "@/lib/agent/terminal-handoff-machine";
import { copyText } from "@/lib/secure-context";
import { input, secondaryBtn } from "@/components/chat/settings-controls";
import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

/**
 * "Continue in Code" in a browser (docs/product/web.md#continue-in-code): the user checks the goal, then gets the ngtr
 * command that starts the session in their project's folder with the chat's context.
 */
export function TerminalHandoffDialog({ state, dispatch, onMake, onClose }: { state: TerminalHandoffState; dispatch: (e: TerminalHandoffEvent) => void; onMake: () => void; onClose: () => void }) {
  const t = useTranslations("chat.handoffDialog");
  const format = useFormatter();
  const [copied, setCopied] = useState(false);
  if (state.status === "idle") return null;

  if (state.status === "ready")
    return (
      <Modal open onClose={onClose} title={t("title")} className="w-[min(34rem,calc(100vw-2rem))]">
        <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6">
          <p className="text-sm text-muted">{t("terminalRun")}</p>
          <div className="flex items-center gap-2 rounded-xl border border-border bg-hover px-3 py-2">
            <code className="min-w-0 flex-1 overflow-x-auto font-mono text-sm whitespace-nowrap">{state.command}</code>
            <button
              type="button"
              className="flex size-9 shrink-0 items-center justify-center rounded-lg hover:bg-background"
              aria-label={copied ? t("copied") : t("copy")}
              data-autofocus
              onClick={() => void copyText(state.command).then(() => setCopied(true))}
            >
              {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
            </button>
          </div>
          <p className="text-xs text-muted">{t("terminalOnce", { time: format.dateTime(state.expiresAt, { hour: "numeric", minute: "2-digit" }) })}</p>
          <p className="text-xs text-muted">{t("terminalInstall")}</p>
          <div className="flex justify-end pt-1">
            <button type="button" className={primaryBtn} onClick={onClose}>
              {t("done")}
            </button>
          </div>
        </div>
      </Modal>
    );

  const busy = terminalHandoffBusy(state);
  const error = terminalHandoffError(state);
  const { kept } = contextMessages(state.req.chat);
  const files = kept.reduce((n, m) => n + (m.attachments?.filter((a) => a.kind !== "video").length ?? 0), 0);
  return (
    <Modal open onClose={onClose} title={t("title")} className="w-[min(34rem,calc(100vw-2rem))]">
      <form
        className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6"
        onSubmit={(e) => {
          e.preventDefault();
          onMake();
        }}
      >
        <p className="text-sm text-muted">{t("terminalIntro", { via: state.req.via })}</p>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("goal")}
          <textarea
            className={`${input} min-h-28 resize-y`}
            value={state.goal}
            placeholder={t("goalPlaceholder")}
            disabled={busy}
            data-autofocus
            onChange={(e) => dispatch({ type: "edit", goal: e.target.value })}
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 size-4" checked={state.include} disabled={busy} onChange={(e) => dispatch({ type: "include", on: e.target.checked })} />
          <span className="flex flex-col">
            {t("include", { count: kept.length })}
            <span className="text-xs text-muted">{t("includeHint", { files })}</span>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error === "timeout" ? t("terminalTimeout") : t("terminalFailed", { error })}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" className={secondaryBtn} onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className={primaryBtn} disabled={!canMake(state)} aria-busy={busy || undefined}>
            {busy ? t("terminalMaking") : t("terminalMake")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
