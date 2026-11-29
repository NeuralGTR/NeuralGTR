"use client";

import { useState } from "react";

import { Badge, Button, Notice, inputClass } from "@/components/account/ui";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { ago, api } from "@/lib/accounts/client";
import { REPORT_REASONS, type Report, type ReportAction } from "@/lib/sharing/types";

import { useConsole } from "../console-context";
import { selectClass } from "../shared";

/**
 * Reports about shared chats (docs/product/sharing.md#moderation): what was reported, as it was then,
 * and the three ways to close it. Removing a chat deletes its messages for everyone.
 */
export function Reports() {
  const [status, setStatus] = useState<"open" | "resolved" | "dismissed" | "all">("open");
  const { data, error, reload } = useAdminData<{ items: Report[] }>(`/api/admin/reports?status=${status}`);
  return (
    <>
      <p className="mb-4 max-w-2xl text-sm leading-6 text-muted">
        People report shared chats and messages here. You see only what was reported (with a little of the chat before it),
        not the rest of the chat. There are no automatic filters: every decision is yours.
      </p>
      <div className="mb-4 flex items-center gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={selectClass} aria-label="Show reports">
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">All</option>
        </select>
        <Button variant="ghost" onClick={() => void reload()}>
          Refresh
        </Button>
      </div>
      {error && <Notice>{error}</Notice>}
      {data && !data.items.length && <p className="py-3 text-sm text-muted">No {status === "all" ? "" : status} reports.</p>}
      <ul className="flex flex-col gap-4">
        {data?.items.map((r) => <ReportCard key={r.id} report={r} onDone={() => void reload()} />)}
      </ul>
    </>
  );
}

function ReportCard({ report: r, onDone }: { report: Report; onDone: () => void }) {
  const { can } = useConsole();
  const { busy, run, notice } = useAdminAction();
  const [note, setNote] = useState("");
  const act = (action: ReportAction) =>
    run(async () => {
      if (action === "remove_chat" && !window.confirm(`Remove "${r.chatTitle}" for everyone? Its messages are deleted.`)) return;
      await api(`/api/admin/reports/${r.id}`, { body: { action, note } });
      onDone();
    });
  return (
    <li className="rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{REPORT_REASONS[r.reason] ?? r.reason}</span>
        <Badge tone={r.status === "open" ? "danger" : "plain"}>{r.status}</Badge>
        {r.chatStatus !== "active" && <Badge>{r.chatStatus === "removed" ? "chat removed" : "chat deleted"}</Badge>}
        <span className="ml-auto text-xs text-muted" title={new Date(r.createdAt).toLocaleString()}>
          {ago(r.createdAt)}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        &ldquo;{r.chatTitle}&rdquo; · owner {r.owner?.email ?? "deleted"} · reported by {r.reporter?.email ?? "someone with the link"}
        {r.messageId ? " · one message" : " · the whole chat"}
      </p>
      {r.details && <p className="mt-2 text-sm leading-6 whitespace-pre-wrap">{r.details}</p>}
      <details className="mt-3 rounded-xl bg-surface text-sm" open={r.status === "open"}>
        <summary className="cursor-pointer px-3 py-2 text-muted select-none">What was reported</summary>
        <ol className="flex flex-col gap-2 px-3 pb-3">
          {r.snapshot.map((m, i) => (
            <li key={i}>
              <span className="text-xs text-muted">{m.role === "user" ? m.author : "Assistant"}</span>
              <p className="leading-6 break-words whitespace-pre-wrap">{m.content || "(no text)"}</p>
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
            placeholder="Note (shown to the chat's members when you remove it)"
            aria-label="Note"
            className={inputClass}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" busy={busy} onClick={() => void act("dismiss")}>
              Dismiss
            </Button>
            {r.messageId && r.chatStatus === "active" && (
              <Button busy={busy} onClick={() => void act("remove_message")}>
                Remove message
              </Button>
            )}
            {r.chatStatus === "active" && (
              <Button variant="danger" busy={busy} onClick={() => void act("remove_chat")}>
                Remove chat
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
