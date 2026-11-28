"use client";

import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

import { CheckIcon, type IconProps } from "@/components/ui/icons";

export interface ActionMenuItem {
  label: string;
  icon: ComponentType<IconProps>;
  onSelect: () => void;
  /** A switch (a tool, private chat): shows on or off instead of closing like an action. */
  on?: boolean;
  /** One short line under the label. */
  hint?: string;
  disabled?: boolean;
}

interface ActionMenuProps {
  /** The button's accessible name. */
  label: string;
  /** What the button shows. */
  children: ReactNode;
  items: ActionMenuItem[];
  /** Opens below the button (the header) or above it (the message box). */
  direction: "down" | "up";
  align: "left" | "right";
  buttonClassName: string;
  /** Classes for the wrapper (e.g. to show it only on phones). */
  className?: string;
  /** Tooltip for the button. */
  title?: string;
  /** A first-run tip anchor (lib/feature-tips.ts). */
  tip?: string;
}

/**
 * A menu of large rows: the message box's "+" menu (attaching files, the Search, Research and Think switches, Canvas)
 * and the phone header's More menu (docs/product/web.md#phones), so a few big targets replace a row of small
 * icons. Rows are 48px tall.
 * The menu is placed against the nearest positioned box (the header or the message box).
 */
export function ActionMenu({ label, children, items, direction, align, buttonClassName, className = "", title, tip }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={`shrink-0 ${className}`}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label={label} aria-haspopup="menu" aria-expanded={open} title={title} data-tip={tip} className={buttonClassName}>
        {children}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className={`animate-fade-up absolute z-30 w-[min(17rem,calc(100%-1rem))] rounded-2xl border border-border bg-background p-1.5 shadow-pop ${
            direction === "down" ? "top-full mt-1" : "bottom-full mb-1.5"
          } ${align === "right" ? "right-2" : "left-2"}`}
        >
          {items.map((it) => (
            <div key={it.label}>
              <button
                type="button"
                role={it.on === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={it.on}
                disabled={it.disabled}
                onClick={() => {
                  it.onSelect();
                  if (it.on === undefined) setOpen(false);
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left transition-colors hover:bg-hover active:bg-hover disabled:opacity-40"
              >
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${it.on ? "bg-accent-soft text-accent-ink" : "bg-surface"}`}>
                  <it.icon size={17} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col py-1.5">
                  <span className="text-[15px] leading-5">{it.label}</span>
                  {it.hint && <span className="text-xs leading-4 text-muted">{it.hint}</span>}
                </span>
                {it.on !== undefined && (
                  <span
                    aria-hidden
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${it.on ? "border-transparent bg-accent text-accent-foreground" : "border-border"}`}
                  >
                    {it.on && <CheckIcon size={12} />}
                  </span>
                )}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
