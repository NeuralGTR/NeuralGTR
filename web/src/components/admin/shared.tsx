"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Badge, Button } from "@/components/account/ui";
import type { StaffRole } from "@/lib/accounts/permissions";
import type { PublicUser } from "@/lib/accounts/types";

/** Pieces several console sections share. */

export const copyBtn = "rounded-lg border border-border bg-background px-3 py-2 text-sm hover:bg-hover";
/** A white panel on the console's grey canvas (console.css). */
export const panel = "console-panel p-4 sm:p-5";
export const selectClass = "rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-muted";

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="console-eyebrow border-b border-border">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={`py-2.5 font-medium ${i === 0 ? "w-1/2 pr-3" : "pr-3"}`}>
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
