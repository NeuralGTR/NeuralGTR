"use client";

import { useState } from "react";

import { AllowanceMeters } from "@/components/account/allowance-meters";
import { Avatar, Bars, Button, Notice, Row, Stat, inputClass } from "@/components/account/ui";
import { CopyButton } from "@/components/ui/copy-button";
import { ArrowLeftIcon } from "@/components/ui/icons";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { ago, api, compact, deviceName } from "@/lib/accounts/client";
import { STAFF_ROLES, STAFF_ROLE_INFO, permissionsFor, type Permission, type StaffRole } from "@/lib/accounts/permissions";
import type { AdminUserDetail } from "@/lib/accounts/types";

import { ConsoleLink, useConsole } from "../console-context";
import { AuditList } from "./audit";
import { Loading, UserBadges, copyBtn, selectClass } from "../shared";

/**
 * One account's page (`/users/<id>`, bookmarkable): usage, staff role, limits, sign-in help,
 * suspension and deletion. Each control shows only when the viewer's staff role may use it on this
 * account; the API checks the same rules again.
 */
export function UserPage({ id }: { id: string }) {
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
        <ArrowLeftIcon size={15} /> All accounts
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
            <Stat label="Today" value={data.usage.today} hint={data.usage.limit === null ? "no limit" : `of ${data.usage.limit}`} />
            <Stat label="All requests" value={compact(data.usage.totals.requests)} />
            <Stat label="Tokens" value={compact(u.tokensTotal)} />
            <Stat label="Last active" value={<span className="text-base">{ago(u.lastSeenAt)}</span>} hint={`joined ${new Date(u.createdAt).toLocaleDateString()}`} />
          </div>
          {data.usage.allowance && (
            <div className="py-3">
              <AllowanceMeters status={data.usage.allowance} />
            </div>
          )}
          <Bars data={data.usage.days.map((d) => ({ day: d.day, value: d.requests }))} label="Requests per day" height={64} />
          {data.models.length > 0 && <p className="mt-2 text-xs text-muted">Models: {data.models.map((m) => `${m.model} (${compact(m.requests)})`).join(", ")}</p>}

          <Row
            title="Staff role"
            hint={
              isMe
                ? "Another admin has to change your own role."
                : u.staffRole
                  ? STAFF_ROLE_INFO[u.staffRole].summary
                  : "Not staff. Staff can sign in to the admin console and have no daily limit."
            }
          >
            {c.can("staff.manage") && !isMe ? (
              <select
                aria-label="Staff role"
                value={u.staffRole ?? ""}
                disabled={a.busy}
                onChange={(e) => {
                  const v = e.target.value as StaffRole | "";
                  void patch(v ? { role: "admin", staffRole: v } : { role: "user" }, v ? `Now ${STAFF_ROLE_INFO[v].label.toLowerCase()}.` : "No longer staff.");
                }}
                className={selectClass}
              >
                <option value="">Not staff</option>
                {STAFF_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {STAFF_ROLE_INFO[r].label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-sm text-muted">{u.staffRole ? STAFF_ROLE_INFO[u.staffRole].label : "None"}</span>
            )}
          </Row>

          {may("users.manage") && (
            <>
              <Row title="Daily request limit" hint={u.dailyLimit === null ? "Uses the site default (Settings)." : `${u.dailyLimit} requests per day for this account.`}>
                <input
                  type="number"
                  min={0}
                  aria-label="Daily limit"
                  placeholder="Default"
                  value={limit ?? u.dailyLimit ?? ""}
                  onChange={(e) => setLimit(e.target.value)}
                  className={`${inputClass} w-28 py-2`}
                />
                <Button busy={a.busy} disabled={limit === null} onClick={() => void patch({ dailyLimit: limit === "" ? null : limit }, "Limit saved.").then(() => setLimit(null))}>
                  Save
                </Button>
              </Row>

              <Row title="Set-password link" hint="A one-time link (24 h) to send the person if they forgot their password.">
                <Button
                  busy={a.busy}
                  onClick={() =>
                    void a.run(async () => {
                      const r = await api<{ token: string }>(`${path}/reset`, { body: {} });
                      setLink(c.productUrl(`/login?reset=${encodeURIComponent(r.token)}`));
                    })
                  }
                >
                  Create link
                </Button>
              </Row>
              {link && (
                <div className="flex items-center gap-2 pb-3">
                  <code className="min-w-0 flex-1 rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs break-all">{link}</code>
                  <CopyButton text={link} label="Copy" showText className={copyBtn} />
                </div>
              )}

              {u.twoFactor && (
                <Row title="Two-step verification" hint="Turn it off if they lost their phone and their recovery codes.">
                  <Button busy={a.busy} onClick={() => void patch({ disable2fa: true }, "Two-step verification turned off.")}>
                    Turn off
                  </Button>
                </Row>
              )}
            </>
          )}

          <Row title={`Devices · ${data.sessions.length}`} hint={data.sessions.map((s) => `${deviceName(s.userAgent)} (${ago(s.lastSeenAt)})`).join(", ") || "Not signed in anywhere."}>
            {may("users.manage") && (
              <Button
                busy={a.busy}
                disabled={!data.sessions.length}
                onClick={() =>
                  void a.run(async () => {
                    const r = await api<{ count: number }>(`${path}/sessions`, { method: "DELETE" });
                    await reload();
                    return `Signed out ${r.count} device${r.count === 1 ? "" : "s"}.`;
                  })
                }
              >
                Sign out everywhere
              </Button>
            )}
          </Row>

          {!isMe && may("users.suspend") && (
            <Row
              title={u.status === "suspended" ? "Suspended" : "Suspend"}
              hint={u.status === "suspended" ? u.suspendedReason || "No reason given." : "Signs them out and blocks sign-in. Their data is kept."}
              stack={u.status !== "suspended"}
            >
              {u.status === "suspended" ? (
                <Button busy={a.busy} onClick={() => void patch({ status: "active" }, "Account restored.")}>
                  Restore
                </Button>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (shown to them)" aria-label="Suspension reason" className={`${inputClass} min-w-48 flex-1 py-2`} />
                  <Button variant="danger" busy={a.busy} onClick={() => void patch({ status: "suspended", reason }, "Account suspended.")}>
                    Suspend
                  </Button>
                </div>
              )}
            </Row>
          )}

          {!isMe && may("users.delete") && (
            <Row title="Delete account" hint="Removes the account, devices and usage for good. The audit log keeps its id." stack>
              <div className="flex flex-wrap gap-2">
                <input value={confirmDelete} onChange={(e) => setConfirmDelete(e.target.value)} placeholder={`Type ${u.email}`} aria-label="Confirm email" className={`${inputClass} min-w-48 flex-1 py-2`} />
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
                  Delete
                </Button>
              </div>
            </Row>
          )}

          {u.staffRole && !c.can("staff.manage") && (
            <p className="py-3 text-xs text-muted">This is a staff account: only admins can change it.</p>
          )}

          {c.can("audit.view") && (
            <>
              <h3 className="mt-4 mb-1 text-sm font-medium">Recent activity</h3>
              <AuditList items={data.audit} />
            </>
          )}
        </>
      )}
    </div>
  );
}
