"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Notice, inputClass } from "@/components/account/ui";
import { DownloadIcon } from "@/components/ui/icons";
import { useAdminData } from "@/hooks/use-admin-data";
import { ago } from "@/lib/accounts/client";
import type { AuditEntry, Page } from "@/lib/accounts/types";

import { ConsoleLink, useConsole } from "../console-context";
import { ExportLink, Pager, selectClass } from "../shared";

/** What each audit action is called. */
function useActionLabels(): Record<string, string> {
  const t = useTranslations("admin.audit");
  return {
    "account.signup": t("actions.accountSignup"),
    "account.delete": t("actions.accountDelete"),
    "account.email_change": t("actions.accountEmailChange"),
    "account.password_change": t("actions.accountPasswordChange"),
    "account.password_reset": t("actions.accountPasswordReset"),
    "account.2fa_enable": t("actions.account2faEnable"),
    "account.2fa_disable": t("actions.account2faDisable"),
    "account.recovery_codes": t("actions.accountRecoveryCodes"),
    "account.passkey_add": t("actions.accountPasskeyAdd"),
    "account.passkey_remove": t("actions.accountPasskeyRemove"),
    "account.sessions_revoke": t("actions.accountSessionsRevoke"),
    "account.session_revoke": t("actions.accountSessionRevoke"),
    "auth.login": t("actions.authLogin"),
    "auth.login_failed": t("actions.authLoginFailed"),
    "auth.login_blocked": t("actions.authLoginBlocked"),
    "auth.mfa_failed": t("actions.authMfaFailed"),
    "auth.passkey_failed": t("actions.authPasskeyFailed"),
    "admin.user_create": t("actions.adminUserCreate"),
    "admin.user_update": t("actions.adminUserUpdate"),
    "admin.user_delete": t("actions.adminUserDelete"),
    "admin.sessions_revoke": t("actions.adminSessionsRevoke"),
    "admin.reset_link": t("actions.adminResetLink"),
    "admin.invite_create": t("actions.adminInviteCreate"),
    "admin.invite_revoke": t("actions.adminInviteRevoke"),
    "admin.settings": t("actions.adminSettings"),
    "share.create": t("actions.shareCreate"),
    "share.delete": t("actions.shareDelete"),
    "share.member_add": t("actions.shareMemberAdd"),
    "share.member_remove": t("actions.shareMemberRemove"),
    "share.leave": t("actions.shareLeave"),
    "share.link_on": t("actions.shareLinkOn"),
    "share.link_off": t("actions.shareLinkOff"),
    "share.report": t("actions.shareReport"),
    "project.create": t("actions.projectCreate"),
    "project.delete": t("actions.projectDelete"),
    "project.member_add": t("actions.projectMemberAdd"),
    "project.member_remove": t("actions.projectMemberRemove"),
    "project.leave": t("actions.projectLeave"),
    "admin.shared_message_remove": t("actions.adminSharedMessageRemove"),
    "admin.shared_chat_remove": t("actions.adminSharedChatRemove"),
    "admin.report_resolve": t("actions.adminReportResolve"),
    "admin.export": t("actions.adminExport"),
    "admin.staff_session_revoke": t("actions.adminStaffSessionRevoke"),
  };
}

/** Audit entries, newest first; accounts link to their pages. */
export function AuditList({ items }: { items: AuditEntry[] }) {
  const t = useTranslations("admin.audit");
  const format = useFormatter();
  const actionLabels = useActionLabels();
  if (!items.length) return <p className="py-3 text-sm text-muted">{t("nothingYet")}</p>;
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
            <time className="w-32 shrink-0 text-xs text-muted tabular-nums" dateTime={new Date(e.at).toISOString()} title={format.dateTime(new Date(e.at), "full")}>
              {ago(e.at)}
            </time>
            <div className="min-w-0">
              <span className={e.action.endsWith("_failed") || e.action.endsWith("_blocked") ? "text-[var(--danger)]" : ""}>{actionLabels[e.action] ?? e.action}</span>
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
  const tr = useTranslations("admin.audit");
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
        <select aria-label={tr("eventType")} value={action} onChange={(e) => (setAction(e.target.value), setPage(1))} className={selectClass}>
          <option value="">{tr("allEvents")}</option>
          <option value="auth.">{tr("signIns")}</option>
          <option value="auth.login_failed">{tr("failedSignIns")}</option>
          <option value="account.">{tr("accountChanges")}</option>
          <option value="admin.">{tr("staffActions")}</option>
          <option value="share.">{tr("sharing")}</option>
        </select>
        <input
          value={actorInput}
          onChange={(e) => setActorInput(e.target.value)}
          placeholder={tr("doneByEmailOr")}
          aria-label={tr("doneBy")}
          className={`${inputClass} w-full min-w-48 flex-1 py-2 sm:w-auto`}
        />
        {can("data.export") && (
          <ExportLink href={`/api/admin/export/audit?${filters}`}>
            <DownloadIcon size={15} /> {tr("csv")}
          </ExportLink>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {data && (
        <p className="mb-1 text-xs text-muted">
          {tr("event", { total: data.total })}
        </p>
      )}
      {data && <AuditList items={data.items} />}
      {data && pages > 1 && (
        <div className="mt-4 flex justify-end text-sm text-muted">
          <Pager page={page} pages={pages} onPage={setPage} prev={tr("newer")} next={tr("older")} />
        </div>
      )}
    </>
  );
}
