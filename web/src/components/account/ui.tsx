"use client";

import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

import { ArrowLeftIcon } from "@/components/ui/icons";

/** Form pieces shared by the sign-in, account and admin pages (same look as Settings). */

export const inputClass =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-muted disabled:opacity-60";

export function Field({ label, hint, ...props }: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} {...props} className={`${inputClass} ${props.className ?? ""}`} />
      {hint && <p className="text-xs leading-5 text-muted">{hint}</p>}
    </div>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-accent-foreground hover:opacity-90",
  secondary: "border border-border hover:bg-hover",
  danger: "border border-[var(--danger)] text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white",
  ghost: "text-muted hover:bg-hover hover:text-foreground",
};

export function Button({
  variant = "secondary",
  busy,
  className = "",
  children,
  ...props
}: { variant?: Variant; busy?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const t = useTranslations("account.ui");
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
    >
      {busy ? t("working") : children}
    </button>
  );
}

export function Notice({ kind = "error", children }: { kind?: "error" | "ok" | "info"; children: ReactNode }) {
  if (!children) return null;
  const tone =
    kind === "error" ? "border-[var(--danger)] text-[var(--danger)]" : kind === "ok" ? "border-foreground" : "border-border text-muted";
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`rounded-lg border px-3.5 py-2.5 text-sm leading-5 ${tone}`}>
      {children}
    </p>
  );
}

/** A title and hint on the left, the control on the right (stacked on phones). */
export function Row({ title, hint, children, stack }: { title: string; hint?: ReactNode; children?: ReactNode; stack?: boolean }) {
  return (
    <div
      className={`flex flex-col gap-3 border-b border-border py-5 last:border-0 ${stack ? "" : "sm:flex-row sm:items-center sm:justify-between sm:gap-8"}`}
    >
      <div className="min-w-0 sm:max-w-md">
        <p className="text-[15px] font-medium">{title}</p>
        {hint && <div className="mt-1 text-sm leading-5 text-muted">{hint}</div>}
      </div>
      {children && <div className={stack ? "flex flex-col gap-3" : "flex shrink-0 flex-wrap gap-2 sm:justify-end"}>{children}</div>}
    </div>
  );
}

/** A full page with a back arrow and a title, like Settings. */
export function PageHeader({ title, back = "/app", right }: { title: string; back?: string; right?: ReactNode }) {
  const t = useTranslations("account.ui");
  return (
    <header data-titlebar="page" className="flex h-16 shrink-0 items-center gap-3 border-b border-border px-3 sm:px-5">
      <Link
        href={back}
        aria-label={t("backToChat")}
        title={t("backToChat")}
        className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
      >
        <ArrowLeftIcon size={19} />
      </Link>
      <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
      <div className="ml-auto flex items-center gap-2">{right}</div>
    </header>
  );
}

/** Side menu on desktop, a scrolling row of tabs on phones. */
export function SectionNav<T extends string>({
  sections,
  value,
  onChange,
  label,
}: {
  sections: { id: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <nav
      aria-label={label}
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 py-2 md:w-56 md:flex-col md:overflow-visible md:border-b-0 md:px-4 md:py-6"
    >
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => onChange(s.id)}
          aria-current={value === s.id ? "page" : undefined}
          className={`flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors ${
            value === s.id ? "bg-hover font-medium text-foreground" : "text-foreground/80 hover:bg-hover hover:text-foreground"
          }`}
        >
          {s.icon && <span className="max-md:hidden">{s.icon}</span>}
          {s.label}
        </button>
      ))}
    </nav>
  );
}

/** A round initial for an account. */
export function Avatar({ name, email, size = 28 }: { name: string; email: string; size?: number }) {
  const letter = (name || email).trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.45 }}
      className="flex shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground"
    >
      {letter}
    </span>
  );
}

/** A small bordered label: "Admin", "Suspended", "2FA". */
export function Badge({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "strong" | "danger" }) {
  const cls =
    tone === "strong"
      ? "bg-accent text-accent-foreground border-transparent"
      : tone === "danger"
        ? "border-[var(--danger)] text-[var(--danger)]"
        : "border-border text-muted";
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>;
}

/** Monochrome bar chart of daily values (oldest first), with the value in each bar's tooltip. */
export function Bars({ data, label, height = 96 }: { data: { day: string; value: number }[]; label: string; height?: number }) {
  const format = useFormatter();
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <figure aria-label={label}>
      <div className="flex items-end gap-[3px]" style={{ height }}>
        {data.map((d) => (
          <div key={d.day} className="group relative flex h-full flex-1 items-end" title={`${d.day}: ${format.number(d.value)}`}>
            <div
              className="w-full rounded-t-[3px] bg-[var(--chart)] transition-colors group-hover:bg-[var(--chart-strong)]"
              style={{ height: `${Math.max(d.value ? 3 : 1, (d.value / max) * 100)}%`, opacity: d.value ? 1 : 0.15 }}
            />
          </div>
        ))}
      </div>
      <figcaption className="mt-1.5 flex justify-between text-[11px] text-muted">
        <span>{data[0]?.day.slice(5)}</span>
        <span>{data.at(-1)?.day.slice(5)}</span>
      </figcaption>
    </figure>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-background px-4 py-3.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** A key, for passkeys. */
export function KeyGlyph() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.85 12.15 8.65-8.65M16 7l2.5 2.5M14 9l2 2" />
    </svg>
  );
}

/** Google's "G" in its own colours, as its branding rules ask for the sign-in button. */
export function GoogleGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
