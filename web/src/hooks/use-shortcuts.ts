"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useMemo, useSyncExternalStore } from "react";

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { keyLabels, keysFor, onShortcuts, parseOwnKeys, savedShortcuts, shortcutFor, type Platform, type ShortcutId } from "@/lib/shortcuts";

/** Which keys are free depends on both: read in the browser only (the app renders after mount). */
export function currentPlatform(): Platform {
  const bridge = desktopBridge();
  if (bridge) return { mac: bridge.platform === "darwin", desktop: true };
  if (typeof navigator === "undefined") return { mac: false, desktop: false };
  return { mac: /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent), desktop: false };
}

/** The user's keys (lib/shortcuts.ts), and how to show an action's: `labels(id)` one per key, `text(id)` for a tooltip ("none" without one). */
export function useShortcuts() {
  const t = useTranslations("shortcuts.keys");
  const saved = useSyncExternalStore(onShortcuts, savedShortcuts, () => "{}");
  return useMemo(() => {
    const platform = currentPlatform();
    const own = parseOwnKeys(saved, platform);
    const words = { shift: t("shift"), enter: t("enter"), esc: t("esc"), space: t("space") };
    const show = (combo: string) => keyLabels(combo, platform, words);
    const labels = (id: ShortcutId) => {
      const combo = keysFor(id, own, platform);
      return combo ? show(combo) : [];
    };
    return { platform, own, show, labels, text: (id: ShortcutId) => labels(id).join(platform.mac ? "" : "+") || "none" };
  }, [saved, t]);
}

/** Tells the desktop app's menu bar which keys the shortcuts have (desktop/src/shortcuts.ts). */
export function useMenuShortcuts(): void {
  const { own, platform } = useShortcuts();
  useEffect(() => {
    if (platform.desktop) desktopCall("shortcuts:set", own).catch(() => undefined);
  }, [own, platform]);
}

/**
 * Runs `handlers[action]` when its keys are pressed anywhere in the window. An action with no handler here, or whose
 * handler answers false, leaves the key alone.
 */
export function useShortcutKeys(handlers: Partial<Record<ShortcutId, () => void | false>>): void {
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const platform = currentPlatform();
    const id = shortcutFor(e, parseOwnKeys(savedShortcuts(), platform), platform);
    if (id && handlers[id] && handlers[id]() !== false) e.preventDefault();
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
