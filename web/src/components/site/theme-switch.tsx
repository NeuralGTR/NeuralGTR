"use client";

import { useSyncExternalStore } from "react";

import { MonitorIcon, MoonIcon, SunIcon } from "@/components/ui/icons";
import { applyTheme, saveCustomTheme, saveTheme, type Theme } from "@/lib/theme";

/**
 * The website footer's System / Light / Dark switch. It saves the same choice as Settings in the app (lib/theme.ts),
 * and picking one clears a plugin's theme, as there. The current choice is read from <html data-theme>, which the
 * root layout's script sets before paint, so the server renders "system" and the client catches up without a flash.
 */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

const current = (): Theme => {
  const t = document.documentElement.dataset.theme;
  return t === "light" || t === "dark" ? t : "system";
};

const OPTIONS = [
  { value: "system", label: "System", Icon: MonitorIcon },
  { value: "light", label: "Light", Icon: SunIcon },
  { value: "dark", label: "Dark", Icon: MoonIcon },
] as const;

export function ThemeSwitch() {
  const theme = useSyncExternalStore(subscribe, current, () => "system" as Theme);
  const pick = (t: Theme) => {
    saveTheme(t);
    saveCustomTheme(null);
    applyTheme(t);
  };
  return (
    <div role="group" aria-label="Theme" className="inline-flex w-fit rounded-full border border-[var(--site-line)] p-0.5">
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          aria-label={label}
          aria-pressed={theme === value}
          title={label}
          onClick={() => pick(value)}
          className={`flex size-8 items-center justify-center rounded-full transition-colors ${
            theme === value ? "bg-[var(--site-fill-2)] text-[var(--site-text)]" : "text-[var(--site-muted)] hover:text-[var(--site-text)]"
          }`}
        >
          <Icon size={15} />
        </button>
      ))}
    </div>
  );
}
