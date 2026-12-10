"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Badge, Button } from "@/components/account/ui";
import type { StaffRole } from "@/lib/accounts/permissions";
import type { PublicUser } from "@/lib/accounts/types";

/** Pieces several console sections share. */

export const copyBtn = "rounded-lg border border-border bg-background px-3 py-2 text-sm hover:bg-hover";
export const selectClass = "rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-muted";

/** One part of a console page: a title, then its content, set off by a hairline and space rather than a box. */
export function Block({ title, hint, action, children }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-border py-8">
      <div className="mb-5">
        <div className="flex items-baseline gap-4">
          <h2 className="flex-1 text-lg font-semibold">{title}</h2>
          {action}
        </div>
        {hint && <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** Numbers side by side, each over its name. */
export function Figures({ items }: { items: { label: string; value: ReactNode; hint?: ReactNode }[] }) {
  return (
    <dl className="flex flex-wrap gap-x-12 gap-y-6 max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-6">
      {items.map((f) => (
        <div key={f.label} className="flex flex-col-reverse justify-end">
          <dt className="mt-0.5 text-sm text-muted">
            {f.label}
            {f.hint && <span className="block">{f.hint}</span>}
          </dt>
          <dd className="text-2xl font-semibold tracking-tight">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A short list of counts, each with a thin bar for its share of the largest. */
export function Top({ title, hint, rows }: { title: string; hint?: ReactNode; rows: { key: string; label: ReactNode; value: number }[] }) {
  const t = useTranslations("admin.shared");
  const format = useFormatter();
  const most = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Block title={title} hint={hint}>
      {rows.length === 0 && <p className="text-sm text-muted">{t("nothingYet")}</p>}
      <ul className="flex flex-col gap-3 text-[15px]">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="tabular-nums">{format.number(r.value)}</span>
            </div>
            <div aria-hidden className="mt-1.5 h-[3px] rounded-full bg-foreground/60" style={{ width: r.value ? `max(3px, ${(r.value / most) * 100}%)` : 0 }} />
          </li>
        ))}
      </ul>
    </Block>
  );
}

/** One of a few, as words in a row: the chosen one is underlined. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (id: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-x-5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-9 border-b-2 text-[15px] transition-colors max-sm:min-h-11 ${value === o.id ? "border-foreground font-medium" : "border-transparent text-muted hover:text-foreground"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A country's name from its two-letter code; the code itself when it isn't one the browser knows. */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-border text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`py-2 font-normal ${i === 0 ? "w-1/2 pr-3" : "pr-3"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pages, onPage, prev, next }: { page: number; pages: number; onPage: (p: number) => void; prev?: string; next?: string }) {
  const t = useTranslations("admin.shared");
  return (
    <div className="flex items-center gap-2">
      <Button variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {prev ?? t("previous")}
      </Button>
      <span className="tabular-nums">
        {page} / {pages}
      </span>
      <Button variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {next ?? t("next")}
      </Button>
    </div>
  );
}

/** What each staff role is called and may do (lib/accounts/permissions.ts has the grants). */
export function useStaffRoleInfo(): Record<StaffRole, { label: string; summary: string }> {
  const t = useTranslations("admin.shared.roles");
  return {
    admin: { label: t("admin"), summary: t("adminSummary") },
    moderator: { label: t("moderator"), summary: t("moderatorSummary") },
    support: { label: t("support"), summary: t("supportSummary") },
    viewer: { label: t("viewer"), summary: t("viewerSummary") },
  };
}

/** Staff role, suspension and sign-in badges for an account. */
export function UserBadges({ u }: { u: Pick<PublicUser, "staffRole" | "status" | "twoFactor" | "passkeys"> }) {
  const t = useTranslations("admin.shared");
  const roleInfo = useStaffRoleInfo();
  return (
    <div className="flex flex-wrap gap-1">
      {u.staffRole && <Badge tone="strong">{roleInfo[u.staffRole].label}</Badge>}
      {u.status === "suspended" && <Badge tone="danger">{t("suspended")}</Badge>}
      {u.twoFactor && <Badge>{t("n2fa")}</Badge>}
      {u.passkeys > 0 && <Badge>{t("passkey")}</Badge>}
    </div>
  );
}

export const Loading = () => {
  const t = useTranslations("admin.shared");
  return <p className="text-sm text-muted">{t("loading")}</p>;
};

/** A plain link that downloads a CSV export (the browser keeps the console's cookie for it). */
export function ExportLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} download className={`${copyBtn} inline-flex items-center gap-1.5 whitespace-nowrap`}>
      {children}
    </a>
  );
}

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "-";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function duration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export const ms = (v: number | null | undefined) => (v === null || v === undefined ? "-" : v < 1000 ? `${Math.round(v)} ms` : `${(v / 1000).toFixed(1)} s`);
