"use client";

import { useTranslations } from "next-intl";
import { Bars, Notice, Stat } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import { compact } from "@/lib/accounts/client";
import type { AdminStats } from "@/lib/accounts/types";

import { ConsoleLink, useConsole } from "../console-context";
import { Loading, Table, panel } from "../shared";

/** Accounts, activity and usage at a glance. Usage is counts only: chats are never on the server. */
export function Overview() {
  const t = useTranslations("admin.overview");
  const { can } = useConsole();
  const { data: s, error } = useAdminData<AdminStats>("/api/admin/stats");
  if (error) return <Notice>{error}</Notice>;
  if (!s) return <Loading />;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("accounts")} value={compact(s.users.total)} hint={t("newThisWeek", { new7d: s.users.new7d })} />
        <Stat label={t("activeToday")} value={compact(s.active.day)} hint={t("thisWeekThisMonth", { week: s.active.week, month: s.active.month })} />
        <Stat label={t("requestsToday")} value={compact(s.requests.today)} hint={t("in7Days", { compact: compact(s.requests.week) })} />
        <Stat label={t("tokens30Days")} value={compact(s.tokens.month)} hint={t("requests", { compact: compact(s.requests.month) })} />
        <Stat label={t("signedInDevices")} value={compact(s.sessions)} />
        <Stat label={t("staff")} value={s.users.admins} />
        <Stat label={t("twoStepOn")} value={s.users.twoFactor} hint={s.users.total ? t("ofAccounts", { round: Math.round((s.users.twoFactor / s.users.total) * 100) }) : undefined} />
        <Stat label={t("suspended")} value={s.users.suspended} />
        <Stat label={t("sharedChats")} value={compact(s.shared.chats)} />
        <Stat
          label={t("openReports")}
          value={s.shared.openReports}
          hint={s.shared.openReports && can("reports.view") ? <ConsoleLink to={{ section: "reports" }} className="underline-offset-4 hover:underline">{t("seeReports")}</ConsoleLink> : undefined}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {(
          [
            [t("charts.requests"), "requests"],
            [t("charts.activeUsers"), "activeUsers"],
            [t("charts.tokens"), "tokens"],
            [t("charts.signups"), "signups"],
          ] as const
        ).map(([title, key]) => (
          <section key={key} className={panel}>
            <h3 className="mb-4 text-sm font-semibold">{title}</h3>
            <Bars data={s.daily.map((d) => ({ day: d.day, value: d[key] }))} label={t("last30Days", { title })} />
          </section>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={panel}>
          <h3 className="mb-2 text-sm font-semibold">{t("models30Days")}</h3>
          {s.models.length === 0 ? (
            <p className="text-sm text-muted">{t("noRequestsYet")}</p>
          ) : (
            <Table head={["Model", "Requests", "Tokens"]}>
              {s.models.map((m) => (
                <tr key={m.model}>
                  <td className="truncate py-2 pr-3 font-mono text-[13px]">{m.model || t("none")}</td>
                  <td className="py-2 pr-3 tabular-nums">{compact(m.requests)}</td>
                  <td className="py-2 tabular-nums">{compact(m.tokens)}</td>
                </tr>
              ))}
            </Table>
          )}
        </section>
        <section className={panel}>
          <h3 className="mb-2 text-sm font-semibold">{t("mostActive7Days")}</h3>
          {s.topUsers.length === 0 ? (
            <p className="text-sm text-muted">{t("noRequestsYet")}</p>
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
