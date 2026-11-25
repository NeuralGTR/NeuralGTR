"use client";

import { useState } from "react";

import { Avatar, Badge, Button, Notice } from "@/components/account/ui";
import { useAdminAction, useAdminData } from "@/hooks/use-admin-data";
import { ago, api, deviceName } from "@/lib/accounts/client";
import { STAFF_ROLES, STAFF_ROLE_INFO } from "@/lib/accounts/permissions";
import type { StaffOverview } from "@/lib/accounts/types";

import { ConsoleLink } from "../console-context";
import { Loading, UserBadges } from "../shared";

/** Seen in the last 10 minutes: shown as on now (sessions update their time every 5 minutes). */
const NOW_MS = 10 * 60_000;

/**
 * Who is on staff and who is signed in to the console right now, with a way to end one session
 * (docs/product/admin.md#staff). Roles are changed on each person's account page.
 */
export function Staff() {
  const { data, error, reload } = useAdminData<StaffOverview>("/api/admin/staff");
  const a = useAdminAction();
  // Read the clock once per visit: render must stay pure.
  const [now] = useState(() => Date.now());
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  return (
    <div className="flex flex-col gap-8">
      <section>
        <h3 className="mb-1 text-sm font-medium">Signed in to the console</h3>
        <p className="mb-3 text-sm text-muted">
          {data.separateHost
            ? "Console sessions end after an hour without use and 12 hours after sign-in."
            : "The console shares this host with the product, so these are staff's sign-ins on this host."}
        </p>
        {a.notice}
        {data.sessions.length === 0 ? (
          <p className="py-3 text-sm text-muted">No one is signed in.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.sessions.map((s) => {
              const active = now - s.lastSeenAt < NOW_MS;
              return (
                <li key={s.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <ConsoleLink to={{ section: "users", userId: s.user.id }} className="truncate font-medium underline-offset-4 hover:underline">
                        {s.user.email}
                      </ConsoleLink>
                      {s.current && <Badge tone="strong">This session</Badge>}
                      {!s.current && active && <Badge>Active now</Badge>}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      {deviceName(s.userAgent)}
                      {s.ip && ` · ${s.ip}`}
                      {s.method && ` · ${s.method}`} · signed in {ago(s.createdAt)} · last seen {ago(s.lastSeenAt)}
                    </p>
                  </div>
                  {!s.current && (
                    <Button
                      variant="ghost"
                      busy={a.busy}
                      onClick={() =>
                        void a.run(async () => {
                          await api(`/api/admin/staff/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
                          await reload();
                          return `Signed ${s.user.email} out of that session.`;
                        })
                      }
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-1 text-sm font-medium">Staff · {data.staff.length}</h3>
        <p className="mb-3 text-sm text-muted">Change someone&apos;s role on their account page. Anything done to a staff account needs an admin.</p>
        <ul className="divide-y divide-border">
          {data.staff.map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-3">
              <Avatar name={u.name} email={u.email} size={30} />
              <div className="min-w-0 flex-1">
                <ConsoleLink to={{ section: "users", userId: u.id }} className="block truncate text-sm font-medium underline-offset-4 hover:underline">
                  {u.name || u.email}
                </ConsoleLink>
                <p className="truncate text-xs text-muted">
                  {u.name && `${u.email} · `}last active {ago(u.lastSeenAt)}
                  {u.sessions ? ` · ${u.sessions} session${u.sessions === 1 ? "" : "s"}` : ""}
                </p>
              </div>
              <UserBadges u={u} />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-medium">What each role can do</h3>
        <dl className="grid gap-3 sm:grid-cols-2">
          {STAFF_ROLES.map((r) => (
            <div key={r} className="rounded-xl border border-border p-3">
              <dt className="text-sm font-medium">{STAFF_ROLE_INFO[r].label}</dt>
              <dd className="mt-1 text-sm leading-5 text-muted">{STAFF_ROLE_INFO[r].summary}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
