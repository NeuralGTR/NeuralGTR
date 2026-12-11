"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import type { AdminStats } from "@/lib/accounts/types";

import { ConsoleLink } from "../console-context";
import { Block, Choice, Figures, Table } from "../shared";
import { ColumnChart } from "./column-chart";

type Measure = "requests" | "tokens" | "activeUsers" | "signups";

/** What signed-in accounts ask of the models: counts only, since chats are never on the server. */
export function ModelUse({ stats: s }: { stats: AdminStats }) {
  const t = useTranslations("admin.modelUse");
  const format = useFormatter();
  const [measure, setMeasure] = useState<Measure>("requests");
  const label = t("measures", { id: measure });
  return (
    <>
      <Block title={t("title")} hint={t("hint")}>
        <Figures
          items={[
            { label: t("requestsToday"), value: format.number(s.requests.today, "compact") },
            { label: t("requestsWeek"), value: format.number(s.requests.week, "compact") },
            { label: t("requestsMonth"), value: format.number(s.requests.month, "compact") },
            { label: t("tokensMonth"), value: format.number(s.tokens.month, "compact") },
            { label: t("sharedChats"), value: format.number(s.shared.chats) },
          ]}
        />
        <div className="mt-8 mb-5">
          <Choice label={t("measure")} value={measure} onChange={setMeasure} options={(["requests", "tokens", "activeUsers", "signups"] as const).map((id) => ({ id, label: t("measures", { id }) }))} />
        </div>
        <ColumnChart bucket="day" label={t("last30Days", { label })} series={[{ label, color: "var(--chart)" }]} points={s.daily.map((d) => ({ at: `${d.day}T00:00:00`, values: [d[measure]] }))} />
      </Block>
      <div className="grid gap-x-12 lg:grid-cols-2">
        <Block title={t("models30Days")}>
          {s.models.length === 0 ? (
            <p className="text-sm text-muted">{t("noRequestsYet")}</p>
          ) : (
            <Table head={[t("model"), t("requests"), t("tokens")]}>
              {s.models.map((m) => (
                <tr key={m.model}>
                  <td className="truncate py-2 pr-3">{m.model || t("none")}</td>
                  <td className="py-2 pr-3 tabular-nums">{format.number(m.requests, "compact")}</td>
                  <td className="py-2 tabular-nums">{format.number(m.tokens, "compact")}</td>
                </tr>
              ))}
            </Table>
          )}
        </Block>
        <Block title={t("mostActive7Days")}>
          {s.topUsers.length === 0 ? (
            <p className="text-sm text-muted">{t("noRequestsYet")}</p>
          ) : (
            <Table head={[t("account"), t("requests"), t("tokens")]}>
              {s.topUsers.map((u) => (
                <tr key={u.id}>
                  <td className="max-w-0 truncate py-2 pr-3">
                    <ConsoleLink to={{ section: "users", userId: u.id }} className="block truncate underline-offset-4 hover:underline">
                      {u.email}
                    </ConsoleLink>
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{format.number(u.requests, "compact")}</td>
                  <td className="py-2 tabular-nums">{format.number(u.tokens, "compact")}</td>
                </tr>
              ))}
            </Table>
          )}
        </Block>
      </div>
    </>
  );
}
