"use client";

import { useTranslations } from "next-intl";
import { useState, type KeyboardEvent } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { Modal } from "@/components/ui/modal";
import { sideBusy, sideComposing, sideOpen, type SideQuestion } from "@/lib/chat/side-question-machine";

import { Markdown } from "./markdown";

interface SidePanelProps {
  state: SideQuestion;
  /** The chat's model, as the picker names it. */
  model: string;
  onAsk: (question: string) => void;
  onStop: () => void;
  onAgain: () => void;
  onClose: () => void;
  /** Puts the question (and its quote) into the message box, to ask it in the chat instead. */
  onAskInChat: (text: string) => void;
  /** What it is asked about: a chat, or a Code session (docs/product/desktop.md#side-questions-in-code). */
  subject?: "chat" | "session";
}

/**
 * A side question (docs/product/web.md#side-questions): asked about the chat, or a quoted part of a reply,
 * and answered here. Neither the question nor the answer is added to the chat.
 */
export function SideQuestionPanel({ state, model, onAsk, onStop, onAgain, onClose, onAskInChat, subject = "chat" }: SidePanelProps) {
  const t = useTranslations("chat.sideQuestionPanel");
  const [draft, setDraft] = useState("");
  const open = sideOpen(state);
  const quote = state.status === "closed" ? "" : state.quote;
  const question = state.status === "asking" || state.status === "answered" || state.status === "failed" ? state.question : draft;
  const submit = () => {
    if (!draft.trim()) return;
    onAsk(draft);
    setDraft("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  const pill = "label inline-flex min-h-10 items-center rounded-full px-4 disabled:opacity-40";

  return (
    <Modal open={open} onClose={onClose} title={t("sideQuestion")} className="w-[min(36rem,calc(100vw-2rem))]">
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-6 pt-1 pb-5">
        <p className="text-xs text-muted">
          {t("answeredByWithThis", { model, subject })}{subject === "session" ? t("withoutTools") : ""}{t("notAddedToThe", { subject })}
        </p>
        {quote && (
          <blockquote className="max-h-32 overflow-y-auto border-l-2 border-border pl-3 text-sm leading-6 whitespace-pre-wrap text-muted">{quote}</blockquote>
        )}
        {sideComposing(state) ? (
          <>
            <textarea
              data-autofocus
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              rows={3}
              placeholder={quote ? t("whatDoYouWant") : t("askAQuickQuestion")}
              aria-label={t("sideQuestion")}
              className="w-full resize-none rounded-xl border border-border bg-transparent px-3 py-2 text-[16px] leading-6 outline-none focus:border-foreground/40"
            />
            <div className="flex justify-end">
              <button type="button" onClick={submit} disabled={!draft.trim()} className={`${pill} bg-foreground text-background`}>
                {t("ask")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="rounded-2xl bg-accent-soft px-4 py-2 text-[15px] leading-6 whitespace-pre-wrap">{question}</p>
            <div role="status" aria-live="polite" className="min-h-7">
              {state.status === "asking" && !state.answer && <span className="shimmer-text text-sm">{t("thinkingAboutIt")}</span>}
              {(state.status === "asking" || state.status === "answered") && state.answer && (
                <Markdown text={state.answer} streaming={state.status === "asking"} />
              )}
              {state.status === "answered" && state.stopped && <p className="mt-1 text-xs text-muted">{t("stopped")}</p>}
              {state.status === "failed" && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {sideBusy(state) ? (
                <button type="button" onClick={onStop} className={`${pill} border border-border hover:bg-hover`}>
                  {t("stop")}
                </button>
              ) : (
                <>
                  {state.status === "answered" && <CopyButton text={state.answer} className="flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-hover" />}
                  <button
                    type="button"
                    onClick={() => onAskInChat(question)}
                    className={`${pill} border border-border hover:bg-hover`}
                    title={t("putTheQuestionIn", { subject })}
                  >
                    {subject === "chat" ? t("askInChat") : t("askTheAgent")}
                  </button>
                  <button type="button" onClick={onAgain} className={`${pill} bg-foreground text-background`}>
                    {t("askAnother")}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
