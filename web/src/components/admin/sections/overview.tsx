"use client";

import { Bars, Notice, Stat } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import { compact } from "@/lib/accounts/client";
import type { AdminStats } from "@/lib/accounts/types";

import { ConsoleLink, useConsole } from "../console-context";
import { Loading, Table } from "../shared";

/** Accounts, activity and usage at a glance. Usage is counts only: chats are never on the server. */
export function Overview() {
  const { can } = useConsole();
  const { data: s, error } = useAdminData<AdminStats>("/api/admin/stats");
  if (error) return <Notice>{error}</Notice>;
  if (!s) return <Loading />;
  return (
    <div className="flex flex-col gap-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Accounts" value={compact(s.users.total)} hint={`${s.users.new7d} new this week`} />
        <Stat label="Active today" value={compact(s.active.day)} hint={`${s.active.week} this week · ${s.active.month} this month`} />
        <Stat label="Requests today" value={compact(s.requests.today)} hint={`${compact(s.requests.week)} in 7 days`} />
        <Stat label="Tokens, 30 days" value={compact(s.tokens.month)} hint={`${compact(s.requests.month)} requests`} />
        <Stat label="Signed-in devices" value={compact(s.sessions)} />
        <Stat label="Staff" value={s.users.admins} />
        <Stat label="Two-step on" value={s.users.twoFactor} hint={s.users.total ? `${Math.round((s.users.twoFactor / s.users.total) * 100)}% of accounts` : undefined} />
        <Stat label="Suspended" value={s.users.suspended} />
        <Stat label="Shared chats" value={compact(s.shared.chats)} />
        <Stat
          label="Open reports"
          value={s.shared.openReports}
          hint={s.shared.openReports && can("reports.view") ? <ConsoleLink to={{ section: "reports" }} className="underline-offset-4 hover:underline">See Reports</ConsoleLink> : undefined}
        />
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        {(
          [
            ["Requests per day", "requests"],
            ["Active accounts per day", "activeUsers"],
            ["Tokens per day", "tokens"],
            ["Sign-ups per day", "signups"],
          ] as const
        ).map(([title, key]) => (
          <section key={key}>
            <h3 className="mb-3 text-sm font-medium">{title}</h3>
            <Bars data={s.daily.map((d) => ({ day: d.day, value: d[key] }))} label={`${title}, last 30 days`} />
          </section>
        ))}
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <h3 className="mb-2 text-sm font-medium">Models, 30 days</h3>
          {s.models.length === 0 ? (
            <p className="text-sm text-muted">No requests yet.</p>
          ) : (
            <Table head={["Model", "Requests", "Tokens"]}>
              {s.models.map((m) => (
                <tr key={m.model}>
                  <td className="truncate py-2 pr-3 font-mono text-[13px]">{m.model || "(none)"}</td>
                  <td className="py-2 pr-3 tabular-nums">{compact(m.requests)}</td>
                  <td className="py-2 tabular-nums">{compact(m.tokens)}</td>
                </tr>
              ))}
            </Table>
          )}
        </section>
        <section>
          <h3 className="mb-2 text-sm font-medium">Most active, 7 days</h3>
          {s.topUsers.length === 0 ? (
            <p className="text-sm text-muted">No requests yet.</p>
          ) : (
            <Table head={["Account", "Requests", "Tokens"]}>
              {s.topUsers.map((u) => (
                <tr key={u.id} className="hover:bg-hover">
                  <td className="max-w-0 truncate py-2 pr-3">
                    <ConsoleLink to={{ section: "users", userId: u.id }} className="block truncate">
                      {u.email}
                    </ConsoleLink>
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{compact(u.requests)}</td>
                  <td className="py-2 tabular-nums">{compact(u.tokens)}</td>
                </tr>
              ))}
            </Table>
          )}
        </section>
      </div>
    </div>
  );
}
