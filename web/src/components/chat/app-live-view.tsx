"use client";

import { useTranslations } from "next-intl";

import { CollapseIcon, ExpandIcon, MonitorIcon } from "@/components/ui/icons";
import { useAppLive } from "@/hooks/use-app-live";

/**
 * While a reply uses an app in the background, that app's window live (docs/product/desktop.md#the-live-view): the
 * one tool display that shows open while it runs (web/AGENTS.md, owner 2026-12-07), since watching the model work is
 * the point. The app's name sits top left, Show window and the collapse button top right, and a pointer marks where the
 * model last clicked. It goes when the reply ends; the calls stay as their quiet line.
 */
export function AppLiveView({ active, className = "" }: { active: boolean; className?: string }) {
  const t = useTranslations("chat.liveView");
  const { view, toggle, show } = useAppLive(active);
  if (!active || view.status !== "live") return null;
  const { frame, collapsed, showFailed } = view;
  return (
    <div className={`overflow-hidden rounded-2xl border border-border bg-surface text-sm ${className}`}>
      <div className="flex min-h-11 items-center gap-2 pl-4 pr-1.5">
        <MonitorIcon size={16} className="shrink-0 text-muted" />
        <span className="truncate font-medium" title={frame.title || undefined}>
          {frame.app}
        </span>
        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-danger" role="img" aria-label={t("live")} />
        <button type="button" onClick={show} className="ml-auto shrink-0 rounded-lg px-2.5 py-1.5 text-muted hover:bg-hover hover:text-foreground">
          {t("showWindow")}
        </button>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t("expand") : t("collapse")}
          title={collapsed ? t("expand") : t("collapse")}
          className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-foreground"
        >
          {collapsed ? <ExpandIcon size={16} /> : <CollapseIcon size={16} />}
        </button>
      </div>
      {showFailed && <p className="px-4 pb-2 text-xs text-danger">{t("showFailed", { app: frame.app })}</p>}
      {!collapsed && (
        <div className="border-t border-border bg-black/40 p-2">
          <div className="relative mx-auto w-fit max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL from the desktop app */}
            <img
              src={frame.image}
              alt={t("alt", { app: frame.app })}
              width={frame.width}
              height={frame.height}
              className="block max-h-[26rem] w-auto max-w-full rounded-lg object-contain"
            />
            {frame.point && (
              <svg
                viewBox="0 0 16 22"
                aria-hidden
                className="pointer-events-none absolute h-6 w-auto drop-shadow transition-[left,top] duration-300"
                style={{ left: `${frame.point.x * 100}%`, top: `${frame.point.y * 100}%` }}
              >
                <path d="M1 1v17l4.5-4.2 3 6.7 3-1.3-3-6.6H15z" fill="white" stroke="black" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
