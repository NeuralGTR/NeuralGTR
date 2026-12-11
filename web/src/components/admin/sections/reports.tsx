"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { Badge, Button, Notice, inputClass } from "@/components/account/ui";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { ago, api } from "@/lib/accounts/client";
import { reportReasonLabel, type Report, type ReportAction } from "@/lib/sharing/types";

import { useConsole } from "../console-context";
import { selectClass } from "../shared";

/**
 * Reports about shared chats (docs/product/sharing.md#moderation): what was reported, as it was then,
 * and the three ways to close it. Removing a chat deletes its messages for everyone.
 */
export function Reports() {
  const t = useTranslations("admin.reports");
  const [status, setStatus] = useState<"open" | "resolved" | "dismissed" | "all">("open");
  const { data, error, reload } = useAdminData<{ items: Report[] }>(`/api/admin/reports?status=${status}`);
  return (
    <>
      <p className="mb-4 max-w-2xl text-sm leading-6 text-muted">
        {t("peopleReportSharedChats")}
      </p>
      <div className="mb-4 flex items-center gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={selectClass} aria-label={t("showReports")}>
          <option value="open">{t("open")}</option>
          <option value="resolved">{t("resolved")}</option>
          <option value="dismissed">{t("dismissed")}</option>
          <option value="all">{t("all")}</option>
        </select>
        <Button variant="ghost" onClick={() => void reload()}>
          {t("refresh")}
        </Button>
      </div>
      {error && <Notice>{error}</Notice>}
      {data && !data.items.length && <p className="py-3 text-sm text-muted">{t("no")} {status === "all" ? "" : status} {t("reports")}</p>}
      <ul className="divide-y divide-border">
        {data?.items.map((r) => <ReportCard key={r.id} report={r} onDone={() => void reload()} />)}
      </ul>
    </>
  );
}

function ReportCard({ report: r, onDone }: { report: Report; onDone: () => void }) {
  const t = useTranslations("admin.reports");
  const format = useFormatter();
  const { can } = useConsole();
  const { busy, run, notice } = useAdminAction();
  const [note, setNote] = useState("");
  const act = (action: ReportAction) =>
    run(async () => {
      if (action === "remove_chat" && !window.confirm(t("confirmRemoveChat", { title: r.chatTitle }))) return;
      await api(`/api/admin/reports/${r.id}`, { body: { action, note } });
      onDone();
    });
  return (
    <li className="py-6">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{reportReasonLabel(r.reason)}</span>
        <Badge tone={r.status === "open" ? "danger" : "plain"}>{r.status}</Badge>
        {r.chatStatus !== "active" && <Badge>{r.chatStatus === "removed" ? t("chatRemoved") : t("chatDeleted")}</Badge>}
        <span className="ml-auto text-xs text-muted" title={format.dateTime(new Date(r.createdAt), "full")}>
          {ago(r.createdAt)}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {t("owner", { chatTitle: r.chatTitle })} {r.owner?.email ?? t("deleted")} {t("reportedBy")} {r.reporter?.email ?? t("someoneWithTheLink")}
        {r.messageId ? t("oneMessage") : r.kind === "code" ? t("aCodeSessionLink") : t("theWholeChat")}
      </p>
      {r.details && <p className="mt-2 text-sm leading-6 whitespace-pre-wrap">{r.details}</p>}
      <details className="mt-3 rounded-xl bg-surface text-sm" open={r.status === "open"}>
        <summary className="cursor-pointer px-3 py-2 text-muted select-none">{t("whatWasReported")}</summary>
        <ol className="flex flex-col gap-2 px-3 pb-3">
          {r.snapshot.map((m, i) => (
            <li key={i}>
              <span className="text-xs text-muted">{m.role === "user" ? m.author : t("assistant")}</span>
              <p className="leading-6 break-words whitespace-pre-wrap">{m.content || t("noText")}</p>
            </li>
          ))}
        </ol>
      </details>
      {r.status === "open" && can("reports.resolve") ? (
        <div className="mt-3 flex flex-col gap-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder={t("noteShownToThe")}
            aria-label={t("note")}
            className={inputClass}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" busy={busy} onClick={() => void act("dismiss")}>
              {t("dismiss")}
            </Button>
            {r.messageId && r.chatStatus === "active" && (
              <Button busy={busy} onClick={() => void act("remove_message")}>
                {t("removeMessage")}
              </Button>
            )}
            {r.chatStatus === "active" && (
              <Button variant="danger" busy={busy} onClick={() => void act("remove_chat")}>
                {r.kind === "code" ? t("removeLink") : t("removeChat")}
              </Button>
            )}
          </div>
          {notice}
        </div>
      ) : (
        r.resolution && <p className="mt-2 text-xs text-muted">{r.resolution}</p>
      )}
    </li>
  );
}
