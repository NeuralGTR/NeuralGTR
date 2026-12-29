import type { CSSProperties, ReactNode } from "react";

/** Shared pieces of the Settings page. */
export const input =
  "w-full rounded-lg border border-border bg-background px-3.5 py-2.5 text-sm outline-none transition-colors focus:border-muted";
export const secondaryBtn = "rounded-full border border-border px-4 py-2 text-sm whitespace-nowrap hover:bg-hover";

/** A title and hint on the left, the control on the right (stacked on phones). */
export function Row({ title, hint, children, stack }: { title: string; hint?: ReactNode; children: ReactNode; stack?: boolean }) {
  return (
    <div
      className={`flex flex-col gap-3 border-b border-border py-4 last:border-0 ${
        stack ? "" : "sm:flex-row sm:items-center sm:justify-between sm:gap-8"
      }`}
    >
      <div className="min-w-0 sm:max-w-lg">
        <p className="text-sm font-medium">{title}</p>
        {hint && <p className="mt-0.5 text-[13px] leading-5 text-muted">{hint}</p>}
      </div>
      <div className={stack ? "flex flex-col gap-3" : "flex shrink-0 flex-col gap-2 sm:items-end"}>{children}</div>
    </div>
  );
}

/**
 * A card of related rows with an optional heading and line under it: Settings' sections are a few of these, the most
 * used first.
 */
export function Group({ title, hint, children, tone }: { title?: string; hint?: ReactNode; children: ReactNode; tone?: "danger" }) {
  return (
    <section className="flex flex-col gap-2">
      {title && (
        <div className="px-1">
          <h3 className={`text-sm font-semibold ${tone === "danger" ? "text-danger" : ""}`}>{title}</h3>
          {hint && <p className="mt-0.5 text-xs leading-4 text-muted">{hint}</p>}
        </div>
      )}
      <div className={`rounded-2xl border bg-background px-4 sm:px-5 ${tone === "danger" ? "border-danger/30" : "border-border"}`}>{children}</div>
    </section>
  );
}

/** Tabs inside a section (Settings → Models), as one segmented control. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string; icon?: ReactNode }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    // Never a row that scrolls sideways: two a row on phones; wider, one row of up to four, or two even rows (the
    // desktop app's six tabs: two rows of three).
    <div
      role="tablist"
      aria-label={label}
      style={{ "--tab-cols": tabs.length <= 4 ? tabs.length : Math.ceil(tabs.length / 2) } as CSSProperties}
      className="grid grid-cols-2 gap-1 rounded-2xl bg-surface p-1 sm:grid-cols-[repeat(var(--tab-cols),minmax(0,1fr))]"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className="flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 text-center text-sm leading-tight text-muted sm:min-h-9 transition-colors hover:text-foreground aria-selected:bg-background aria-selected:font-medium aria-selected:text-foreground aria-selected:shadow-sm"
        >
          {/* Phones show the labels alone, to keep the cells short. */}
          {tab.icon && <span className="hidden sm:contents">{tab.icon}</span>}
          {tab.label}
        </button>
      ))}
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
