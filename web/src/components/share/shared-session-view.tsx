"use client";

import { useFormatter, useTranslations } from "next-intl";

import { NoteRow } from "@/components/code/note-row";
import { BulbIcon, ChatBubbleIcon, CollapseIcon, InfoIcon } from "@/components/ui/icons";
import { Markdown } from "@/components/chat/markdown";
import { Lookups, ToolCard } from "@/components/code/tool-card";
import type { AgentItem } from "@/lib/agent/loop";
import type { SharedSessionContent } from "@/lib/agent/session-share";
import { emptyAssistant, transcriptEntries } from "@/lib/agent/transcript";

/** The app's own notes in a session ("Sent by NeuralGTR Code, not the user.") start with this. */
const APP_NOTE = /^\(Sent by NeuralGTR Code, not the user\.\)\s*/;

/**
 * A Code session shared as a link (docs/product/sharing.md#code-session-links), read only: the transcript folded as the
 * app folds it (lib/agent/transcript.ts), each edit with the files it changed, and nothing to click that would act.
 */
export function SharedSessionView({ session }: { session: SharedSessionContent }) {
  const t = useTranslations("share.sharedSession");
  const format = useFormatter();
  const entries = transcriptEntries(session.items);
  return (
    <>
      <h1 className="mt-4 mb-1 text-2xl font-semibold tracking-tight break-words">{session.title || t("untitled")}</h1>
      <p className="mb-2 text-sm text-muted">
        {session.model
          ? t("readOnlyWithModel", { model: session.model, value: format.dateTime(new Date(session.updatedAt), "full") })
          : t("readOnly", { value: format.dateTime(new Date(session.updatedAt), "full") })}
      </p>
      <p className="mb-8 text-xs leading-5 text-muted">{session.diffs ? t("whatIsSharedWithDiffs") : t("whatIsShared")}</p>
      <div className="flex flex-col gap-5">
        {entries.map((e) => (e.kind === "lookups" ? <Lookups key={e.id} tools={e.tools} /> : <Item key={e.item.id} item={e.item} changes={session.changes} />))}
      </div>
    </>
  );
}

function Item({ item: it, changes }: { item: AgentItem; changes: SharedSessionContent["changes"] }) {
  const t = useTranslations("share.sharedSession");
  switch (it.kind) {
    case "checkpoint":
      return null;
    case "user":
      if (it.auto)
        return (
          <NoteRow icon={it.from ? <ChatBubbleIcon size={14} /> : <InfoIcon size={14} />} label={it.from ? t("noteFrom", { title: it.from.title }) : t("appNote")}>
            <p className="break-words whitespace-pre-wrap">{it.text.replace(APP_NOTE, "")}</p>
          </NoteRow>
        );
      return (
        <div className="flex flex-col items-end gap-1">
          <div className="max-w-[85%] rounded-3xl bg-surface px-4 py-2.5 text-[15px] break-words whitespace-pre-wrap">
            {it.command ? <span className="font-mono text-[14px]">{it.command}</span> : it.text}
          </div>
          {!!it.attachments?.length && <span className="text-xs text-muted">{t("attachments", { count: it.attachments.length })}</span>}
        </div>
      );
    case "assistant":
      if (emptyAssistant(it)) return null;
      return (
        <div className="flex min-w-0 flex-col gap-2">
          {it.reasoning && (
            <NoteRow icon={<BulbIcon size={14} />} label={t("thinking")}>
              <p className="break-words whitespace-pre-wrap">{it.reasoning}</p>
            </NoteRow>
          )}
          {it.text && (
            <div className="text-[15px] leading-7">
              <Markdown text={it.text} />
            </div>
          )}
        </div>
      );
    case "tool":
      return <ToolCard item={it} changes={changes[it.id]} />;
    case "plan":
      return (
        <div className="rounded-2xl border border-border p-4">
          <p className="mb-2 text-xs font-medium tracking-wide text-muted uppercase">{t("plan")}</p>
          <div className="text-[15px] leading-7">
            <Markdown text={it.plan} />
          </div>
        </div>
      );
    case "compaction":
      return it.status === "done" ? <NoteRow icon={<CollapseIcon size={14} />} label={t("compacted", { steps: it.steps })} /> : null;
    case "error":
      return <p className="rounded-xl border border-danger/40 px-3 py-2 text-sm break-words text-danger">{it.text}</p>;
  }
}
