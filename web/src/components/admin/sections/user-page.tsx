"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { AllowanceMeters } from "@/components/account/allowance-meters";
import { Avatar, Bars, Button, Notice, Row, Stat, inputClass } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { ago, api, compact, deviceName } from "@/lib/accounts/client";
import { STAFF_ROLES, permissionsFor, type Permission, type StaffRole } from "@/lib/accounts/permissions";
import type { AdminUserDetail } from "@/lib/accounts/types";

import { ConsoleLink, useConsole } from "../console-context";
import { AuditList } from "./audit";
import { Loading, UserBadges, copyBtn, selectClass, useStaffRoleInfo } from "../shared";

/**
 * One account's page (`/users/<id>`, bookmarkable): usage, staff role, limits, sign-in help,
 * suspension and deletion. Each control shows only when the viewer's staff role may use it on this
 * account; the API checks the same rules again.
 */
export function UserPage({ id }: { id: string }) {
  const t = useTranslations("admin.userPage");
  const format = useFormatter();
  const roleInfo = useStaffRoleInfo();
  const c = useConsole();
  const { data, error, reload } = useAdminData<AdminUserDetail>(`/api/admin/users/${encodeURIComponent(id)}`);
  const a = useAdminAction();
  const [reason, setReason] = useState("");
  const [limit, setLimit] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState("");
  const u = data?.user;
  const isMe = id === c.me.id;
  const may = (p: Permission) => permissionsFor(p, !!u?.staffRole).every(c.can);
  const path = `/api/admin/users/${encodeURIComponent(id)}`;

  const patch = (body: Record<string, unknown>, done: string) =>
    a.run(async () => {
      await api(path, { method: "PATCH", body });
      await reload();
      return done;
    });

  return (
    <div className="flex flex-col gap-1">
      <ConsoleLink to={{ section: "users" }} className="mb-2 inline-flex items-center gap-1.5 self-start text-sm text-muted hover:text-foreground">
        <ArrowLeftIcon size={15} /> {t("allAccounts")}
      </ConsoleLink>
      {error && <Notice>{error}</Notice>}
      {!data && !error && <Loading />}
      {u && data && (
        <>
          <div className="flex flex-wrap items-center gap-3 pb-2">
            <Avatar name={u.name} email={u.email} size={44} />
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-lg font-semibold">{u.name || u.email}</h3>
              <p className="truncate text-sm text-muted">
                {u.name && `${u.email} · `}
                <span className="font-mono text-xs">{u.id}</span>
              </p>
            </div>
            <UserBadges u={u} />
          </div>
          {a.notice}

          <div className="grid grid-cols-2 gap-3 py-3 sm:grid-cols-4">
            <Stat label={t("today")} value={data.usage.today} hint={data.usage.limit === null ? t("noLimit") : t("of", { limit: data.usage.limit })} />
            <Stat label={t("allRequests")} value={compact(data.usage.totals.requests)} />
            <Stat label={t("tokens")} value={compact(u.tokensTotal)} />
            <Stat label={t("lastActive")} value={<span className="text-base">{ago(u.lastSeenAt)}</span>} hint={t("joined", { value: format.dateTime(new Date(u.createdAt), "short") })} />
          </div>
          {data.usage.allowance && (
            <div className="py-3">
              <AllowanceMeters status={data.usage.allowance} />
            </div>
          )}
          <Bars data={data.usage.days.map((d) => ({ day: d.day, value: d.requests }))} label={t("requestsPerDay")} height={64} />
          {data.models.length > 0 && <p className="mt-2 text-xs text-muted">{t("models", { join: format.list(data.models.map((m) => `${m.model} (${compact(m.requests)})`), "unit") })}</p>}

          <Row
            title={t("staffRole")}
            hint={
              isMe
                ? t("anotherAdminHasTo")
                : u.staffRole
                  ? roleInfo[u.staffRole].summary
                  : t("notStaffStaffCan")
            }
          >
            {c.can("staff.manage") && !isMe ? (
              <select
                aria-label={t("staffRole")}
                value={u.staffRole ?? ""}
                disabled={a.busy}
                onChange={(e) => {
                  const v = e.target.value as StaffRole | "";
                  void patch(v ? { role: "admin", staffRole: v } : { role: "user" }, t("roleNotice", { role: v ? roleInfo[v].label : "none" }));
                }}
                className={selectClass}
              >
                <option value="">{t("notStaff")}</option>
                {STAFF_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {roleInfo[r].label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-sm text-muted">{u.staffRole ? roleInfo[u.staffRole].label : t("none")}</span>
            )}
          </Row>

          {may("users.manage") && (
            <>
              <Row title={t("dailyRequestLimit")} hint={u.dailyLimit === null ? t("usesTheSiteDefault") : t("requestsPerDayFor", { dailyLimit: u.dailyLimit })}>
                <input
                  type="number"
                  min={0}
                  aria-label={t("dailyLimit")}
                  placeholder={t("default")}
                  value={limit ?? u.dailyLimit ?? ""}
                  onChange={(e) => setLimit(e.target.value)}
                  className={`${inputClass} w-28 py-2`}
                />
                <Button busy={a.busy} disabled={limit === null} onClick={() => void patch({ dailyLimit: limit === "" ? null : limit }, t("limitSaved")).then(() => setLimit(null))}>
                  {t("save")}
                </Button>
              </Row>

              <Row title={t("setPasswordLink")} hint={t("aOneTimeLink")}>
                <Button
                  busy={a.busy}
                  onClick={() =>
                    void a.run(async () => {
                      const r = await api<{ token: string }>(`${path}/reset`, { body: {} });
                      setLink(c.productUrl(`/login?reset=${encodeURIComponent(r.token)}`));
                    })
                  }
                >
                  {t("createLink")}
                </Button>
              </Row>
              {link && (
                <div className="flex items-center gap-2 pb-3">
                  <code className="min-w-0 flex-1 rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs break-all">{link}</code>
                  <CopyButton text={link} label={t("copy")} showText className={copyBtn} />
                </div>
              )}

              {u.twoFactor && (
                <Row title={t("twoStepVerification")} hint={t("turnItOffIf")}>
                  <Button busy={a.busy} onClick={() => void patch({ disable2fa: true }, t("twoStepOff"))}>
                    {t("turnOff")}
                  </Button>
                </Row>
              )}
            </>
          )}

          <Row title={t("devices", { length: data.sessions.length })} hint={format.list(data.sessions.map((s) => `${deviceName(s.userAgent)} (${ago(s.lastSeenAt)})`), "unit") || t("notSignedInAnywhere")}>
            {may("users.manage") && (
              <Button
                busy={a.busy}
                disabled={!data.sessions.length}
                onClick={() =>
                  void a.run(async () => {
                    const r = await api<{ count: number }>(`${path}/sessions`, { method: "DELETE" });
                    await reload();
                    return t("signedOutDevices", { count: r.count });
                  })
                }
              >
                {t("signOutEverywhere")}
              </Button>
            )}
          </Row>

          {!isMe && may("users.suspend") && (
            <Row
              title={u.status === "suspended" ? t("suspended") : t("suspend")}
              hint={u.status === "suspended" ? u.suspendedReason || t("noReasonGiven") : t("signsThemOutAnd")}
              stack={u.status !== "suspended"}
            >
              {u.status === "suspended" ? (
                <Button busy={a.busy} onClick={() => void patch({ status: "active" }, t("accountRestored"))}>
                  {t("restore")}
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("reasonShownToThem")} aria-label={t("suspensionReason")} className={`${inputClass} min-w-48 flex-1 py-2`} />
                  <Button variant="danger" busy={a.busy} onClick={() => void patch({ status: "suspended", reason }, t("accountSuspended"))}>
                    {t("suspend")}
                  </Button>
                </div>
              )}
            </Row>
          )}

          {!isMe && may("users.delete") && (
            <Row title={t("deleteAccount")} hint={t("removesTheAccountDevices")} stack>
              <div className="flex flex-wrap gap-2">
                <input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder={t("type", { email: u.email })} aria-label={t("confirmEmail")} className={`${inputClass} min-w-48 flex-1 py-2`} />
                <Button
                  variant="danger"
                  busy={a.busy}
                  disabled={confirmDelete.trim().toLowerCase() !== u.email}
                  onClick={() =>
                    void a.run(async () => {
                      await api(path, { method: "DELETE" });
                      c.go({ section: "users" });
                    })
                  }
                >
                  {t("delete")}
                </Button>
              </div>
            </Row>
          )}

          {u.staffRole && !c.can("staff.manage") && (
            <p className="py-3 text-xs text-muted">{t("thisIsAStaff")}</p>
          )}

          {c.can("audit.view") && (
            <>
              <h3 className="mt-4 mb-1 text-sm font-medium">{t("recentActivity")}</h3>
              <AuditList items={data.audit} />
            </>
          )}
        </>
      )}
    </div>
  );
}
