"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { desktopCall } from "@/lib/desktop/desktop-bridge";

import { Row } from "./settings-controls";

type AwakeMode = "off" | "working" | "display";

/**
 * Settings → General → Keep this computer awake, in the desktop app (docs/product/desktop.md#keeping-the-computer-awake):
 * while a Code turn runs or a local model loads, answers or downloads, the computer doesn't go to sleep on its own, and
 * with "screen on" the screen stays on too. The main process keeps the setting and holds the blocker (desktop/src/keep-awake.ts).
 */
export function KeepAwakeRow() {
  const t = useTranslations("settings.keepAwake");
  const [mode, setMode] = useState<AwakeMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    desktopCall<{ mode: AwakeMode }>("keep-awake:get").then(
      (r) => live && setMode(r.mode),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  if (!mode) return null;
  const change = (next: AwakeMode) => {
    const before = mode;
    setMode(next);
    setError(null);
    desktopCall("keep-awake:set", { mode: next }).catch(() => {
      setMode(before);
      setError(t("couldntSave"));
    });
  };

  return (
    <Row title={t("title")} hint={error ?? t("hint")}>
      <select value={mode} onChange={(e) => change(e.target.value as AwakeMode)} aria-label={t("title")} className="min-h-9 rounded-full border border-border bg-background px-3 text-sm">
        <option value="working">{t("working")}</option>
        <option value="display">{t("display")}</option>
        <option value="off">{t("off")}</option>
      </select>
    </Row>
  );
}
