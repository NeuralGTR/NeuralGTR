"use client";

import { useEffect, useState } from "react";

import { Notice, inputClass } from "@/components/account/ui";
import { DownloadIcon } from "@/components/ui/icons";
import { useAdminData } from "@/hooks/use-admin-data";
import { ago } from "@/lib/accounts/client";
import type { AuditEntry, Page } from "@/lib/accounts/types";

import { ConsoleLink, useConsole } from "../console-context";
import { ExportLink, Pager, selectClass } from "../shared";

export const ACTION_LABELS: Record<string, string> = {
  "account.signup": "Signed up",
  "account.delete": "Deleted their account",
  "account.email_change": "Changed email",
  "account.password_change": "Changed password",
  "account.password_reset": "Set password from a link",
  "account.2fa_enable": "Turned on two-step",
  "account.2fa_disable": "Turned off two-step",
  "account.recovery_codes": "New recovery codes",
  "account.passkey_add": "Added a passkey",
  "account.passkey_remove": "Removed a passkey",
  "account.sessions_revoke": "Signed out other devices",
  "account.session_revoke": "Signed out a device",
  "auth.login": "Signed in",
  "auth.login_failed": "Failed sign-in",
  "auth.login_blocked": "Sign-in blocked",
  "auth.mfa_failed": "Wrong two-step code",
  "auth.passkey_failed": "Failed passkey sign-in",
  "admin.user_create": "Admin added account",
  "admin.user_update": "Admin changed account",
  "admin.user_delete": "Admin deleted account",
  "admin.sessions_revoke": "Admin signed out devices",
  "admin.reset_link": "Admin made set-password link",
  "admin.invite_create": "Invite created",
  "admin.invite_revoke": "Invite revoked",
  "admin.settings": "Settings changed",
  "share.create": "Shared a chat",
  "share.delete": "Stopped sharing a chat",
  "share.member_add": "Added someone to a chat",
  "share.member_remove": "Removed someone from a chat",
  "share.leave": "Left a shared chat",
  "share.link_on": "Turned on a chat link",
  "share.link_off": "Turned off a chat link",
  "share.report": "Reported a chat",
  "admin.shared_message_remove": "Admin removed a message",
  "admin.shared_chat_remove": "Admin removed a chat",
  "admin.report_resolve": "Admin closed a report",
  "admin.export": "Exported data (CSV)",
  "admin.staff_session_revoke": "Ended a console session",
};

/** Audit entries, newest first; accounts link to their pages. */
export function AuditList({ items }: { items: AuditEntry[] }) {
  if (!items.length) return <p className="py-3 text-sm text-muted">Nothing yet.</p>;
  return (
    <ul className="divide-y divide-border">
      {items.map((e) => {
        const detail = Object.entries(e.detail)
          .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
          .join(" · ");
        const who = (p: AuditEntry["actor"]) =>
          p && (
            <ConsoleLink to={{ section: "users", userId: p.id }} className="underline-offset-4 hover:underline">
              {p.email}
            </ConsoleLink>
          );
        return (
          <li key={e.id} className="flex flex-col gap-0.5 py-2.5 text-sm sm:flex-row sm:items-baseline sm:gap-4">
            <time className="w-32 shrink-0 text-xs text-muted tabular-nums" dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
              {ago(e.at)}
            </time>
            <div className="min-w-0">
              <span className={e.action.endsWith("_failed") || e.action.endsWith("_blocked") ? "text-[var(--danger)]" : ""}>{ACTION_LABELS[e.action] ?? e.action}</span>
              <span className="break-words text-muted">
                {e.actor && <> · {who(e.actor)}</>}
                {e.target && e.target.id !== e.actor?.id && <> → {who(e.target)}</>}
                {e.ip && <> · {e.ip}</>}
              </span>
              {detail && (
                <p className="truncate text-xs text-muted" title={detail}>
                  {detail}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The whole audit log: filter by event type and by who did it, page through, export as CSV. */
export function Audit() {
  const { can } = useConsole();
  const [action, setAction] = useState("");
  const [actorInput, setActorInput] = useState("");
  const [actor, setActor] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setActor(actorInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [actorInput]);
  const filters = new URLSearchParams({ action, actor });
  const { data, error } = useAdminData<Page<AuditEntry>>(`/api/admin/audit?${filters}&page=${page}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select aria-label="Event type" value={action} onChange={(e) => (setAction(e.target.value), setPage(1))} className={selectClass}>
          <option value="">All events</option>
          <option value="auth.">Sign-ins</option>
          <option value="auth.login_failed">Failed sign-ins</option>
          <option value="account.">Account changes</option>
          <option value="admin.">Staff actions</option>
          <option value="share.">Sharing</option>
        </select>
        <input
          value={actorInput}
          onChange={(e) => setActorInput(e.target.value)}
          placeholder="Done by (email or id)"
          aria-label="Done by"
          className={`${inputClass} w-full min-w-48 flex-1 py-2 sm:w-auto`}
        />
        {can("data.export") && (
          <ExportLink href={`/api/admin/export/audit?${filters}`}>
            <DownloadIcon size={15} /> CSV
          </ExportLink>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {data && (
        <p className="mb-1 text-xs text-muted">
          {data.total} event{data.total === 1 ? "" : "s"}
        </p>
      )}
      {data && <AuditList items={data.items} />}
      {data && pages > 1 && (
        <div className="mt-4 flex justify-end text-sm text-muted">
          <Pager page={page} pages={pages} onPage={setPage} prev="Newer" next="Older" />
        </div>
      )}
    </>
  );
}
