"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { BrandTile } from "@/components/ui/brand-tile";
import { useLocalStatus } from "@/hooks/use-local-models";
import { useReadAheadState } from "@/hooks/use-read-ahead";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { downloadBusy, downloadShare } from "@/lib/models/local-models";
import { localConnectionId } from "@/lib/models/local-label";
import { externalModelId } from "@/lib/models/providers";
import { readingOf } from "@/lib/models/read-ahead";
import { makerFromName } from "@/lib/models/model-strengths";

import { RunState } from "./local-models-settings";

/**
 * The header's "N models running" button in NeuralGTR Desktop (docs/product/local-models.md): shown while a
 * local model runs or downloads, and its menu lists them with Stop, Stop all and a way to Settings → Models. Each
 * running model holds memory until it's stopped, so this keeps that visible from every chat.
 */
export function RunningModels({ onManage }: { onManage: () => void }) {
  const t = useTranslations("localModels.running");
  const status = useLocalStatus();
  const ahead = useReadAheadState();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const running = status?.models.filter((m) => m.running) ?? [];
  // Said to be running only once a message would be answered right away.
  const preparing = running.some((m) => !m.running?.ready || readingOf(ahead, externalModelId(localConnectionId(m.id), m.id)));
  const d = status?.download ?? { status: "idle" as const };
  const busy = downloadBusy(d);
  if (!running.length && !busy) return null;

  const stop = (ids: string[]) => {
    setError(null);
    setStopping((s) => [...s, ...ids]);
    Promise.all(ids.map((id) => desktopCall("local-models:stop", { id }))).then(
      () => setStopping((s) => s.filter((x) => !ids.includes(x))),
      (e: unknown) => {
        setStopping((s) => s.filter((x) => !ids.includes(x)));
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  const share = downloadShare(d);

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={preparing ? t("preparing") : running.length ? t("button", { count: running.length }) : t("downloading", { name: d.status === "idle" ? "" : d.label })}
        className="flex h-9 items-center gap-2 rounded-full border border-border px-3 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground max-sm:h-10 max-sm:w-10 max-sm:justify-center max-sm:px-0"
      >
        <span className="relative flex size-2.5 items-center justify-center" aria-hidden>
          <span className={`absolute inline-flex size-full rounded-full ${running.length && !preparing ? "animate-ping bg-emerald-500/50" : "bg-transparent"}`} />
          <span className={`relative inline-flex size-2 rounded-full ${running.length && !preparing ? "bg-emerald-500" : "bg-accent animate-pulse"}`} />
        </span>
        <span className="max-sm:hidden">{preparing ? t("preparing") : running.length ? t("button", { count: running.length }) : t("downloadingShort")}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t("title")}
          className="absolute top-full right-0 z-40 mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-border bg-background p-2 shadow-soft"
        >
          <div className="px-2 pt-1 pb-2">
            <p className="text-sm font-semibold">{t("title")}</p>
            <p className="text-xs leading-4 text-muted">{t("hint")}</p>
          </div>
          {running.map((m) => (
            <div key={m.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
              <BrandTile maker={makerFromName(m.repo ?? m.name)} name={m.name} size={32} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{m.name}</span>
                <RunState model={m} />
              </span>
              <button
                type="button"
                disabled={stopping.includes(m.id)}
                onClick={() => stop([m.id])}
                aria-label={t("stopName", { name: m.name })}
                className="min-h-8 rounded-full border border-border px-3 text-xs hover:bg-hover disabled:opacity-50"
              >
                {t("stop")}
              </button>
            </div>
          ))}
          {busy && (
            <div className="flex items-center gap-3 px-2 py-2" aria-live="polite">
              <BrandTile maker={makerFromName(d.label)} name={d.label} size={32} />
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="truncate text-sm">{t("downloading", { name: d.label })}</span>
                <span className="h-1 overflow-hidden rounded-full bg-surface">
                  <span
                    className={`block h-full rounded-full bg-accent ${share === null ? "w-1/4 animate-pulse" : ""}`}
                    style={share === null ? undefined : { width: `${Math.max(2, share * 100)}%` }}
                  />
                </span>
              </span>
            </div>
          )}
          {error && <p className="px-2 pb-1 text-xs text-danger">{error}</p>}
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-border px-1 pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
              className="min-h-8 rounded-full px-3 text-xs text-muted hover:bg-hover hover:text-foreground"
            >
              {t("manage")}
            </button>
            {running.length > 1 && (
              <button
                type="button"
                onClick={() => stop(running.map((m) => m.id))}
                className="min-h-8 rounded-full px-3 text-xs text-danger hover:bg-hover"
              >
                {t("stopAll")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
