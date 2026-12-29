"use client";

import { useTranslations } from "next-intl";

import { contextMessages } from "@/lib/agent/handoff";
import { handoffBusy, handoffError, startOf, type HandoffEvent, type HandoffState } from "@/lib/agent/handoff-machine";
import { input, secondaryBtn } from "@/components/chat/settings-controls";
import { FolderIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";

/**
 * "Continue in Code" (docs/product/web.md#continue-in-code): the user picks the project, checks the goal and starts a
 * Code session with the chat's context. Opened from a chat's menu or by the model's continue_in_code call.
 */
export function HandoffDialog({ state, dispatch, onStart, onCancel }: { state: HandoffState; dispatch: (e: HandoffEvent) => void; onStart: () => void; onCancel: () => void }) {
  const t = useTranslations("chat.handoffDialog");
  if (state.status === "idle") return null;
  const busy = handoffBusy(state);
  const error = handoffError(state);
  const projects = state.status === "loading" ? [] : state.projects;
  const projectId = state.status === "loading" ? null : state.projectId;
  const { kept } = contextMessages(state.req.chat);
  const files = kept.reduce((n, m) => n + (m.attachments?.length ?? 0), 0);

  return (
    <Modal open onClose={onCancel} title={t("title")} className="w-[min(34rem,calc(100vw-2rem))]">
      <form
        className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6"
        onSubmit={(e) => {
          e.preventDefault();
          onStart();
        }}
      >
        <p className="text-sm text-muted">{t("intro", { via: state.req.via })}</p>
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("goal")}
          <textarea
            className={`${input} min-h-28 resize-y`}
            value={state.goal}
            placeholder={t("goalPlaceholder")}
            data-autofocus
            onChange={(e) => dispatch({ type: "edit", goal: e.target.value })}
          />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 size-4" checked={state.include} onChange={(e) => dispatch({ type: "include", on: e.target.checked })} />
          <span className="flex flex-col">
            {t("include", { count: kept.length })}
            <span className="text-xs text-muted">{t("includeHint", { files })}</span>
          </span>
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend className="pb-1 text-sm font-medium">{t("project")}</legend>
          {state.status === "loading" ? (
            <p className="text-sm text-muted">{t("loading")}</p>
          ) : (
            <>
              {projects.length === 0 && <p className="text-sm text-muted">{t("noProjects")}</p>}
              <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                {projects.map((p) => (
                  <label key={p.id} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-sm hover:bg-hover ${p.id === projectId ? "bg-hover" : ""}`}>
                    <input type="radio" name="handoff-project" className="size-4" checked={p.id === projectId} onChange={() => dispatch({ type: "pick", projectId: p.id })} />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{p.name}</span>
                      <span className="truncate text-xs text-muted">{p.root}</span>
                    </span>
                  </label>
                ))}
              </div>
              <button type="button" className={`${secondaryBtn} flex items-center gap-2 self-start`} disabled={busy} onClick={() => dispatch({ type: "add-folder" })}>
                <FolderIcon size={15} />
                {t("openFolder")}
              </button>
            </>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error === "timeout" ? t("timeout") : t("failed", { error })}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" className={secondaryBtn} onClick={onCancel}>
            {t("cancel")}
          </button>
          <button type="submit" className={primaryBtn} disabled={!startOf(state)}>
            {t("start")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
