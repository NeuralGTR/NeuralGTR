import type { ReactNode } from "react";

/** Shared pieces of the Settings page. */
export const input =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-muted";
export const secondaryBtn = "rounded-full border border-border px-4 py-2 text-sm whitespace-nowrap hover:bg-hover";

/** A title and hint on the left, the control on the right (stacked on phones). */
export function Row({ title, hint, children, stack }: { title: string; hint?: ReactNode; children: ReactNode; stack?: boolean }) {
  return (
    <div
      className={`flex flex-col gap-3 border-b border-border py-5 last:border-0 ${
        stack ? "" : "sm:flex-row sm:items-center sm:justify-between sm:gap-8"
      }`}
    >
      <div className="min-w-0 sm:max-w-md">
        <p className="text-[15px] font-medium">{title}</p>
        {hint && <p className="mt-1 text-sm leading-5 text-muted">{hint}</p>}
      </div>
      <div className={stack ? "flex flex-col gap-3" : "flex shrink-0 flex-col gap-2 sm:items-end"}>{children}</div>
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-border"}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-background shadow-soft transition-transform ${
          checked ? "translate-x-5" : ""
        }`}
      />
    </button>
  );
}
