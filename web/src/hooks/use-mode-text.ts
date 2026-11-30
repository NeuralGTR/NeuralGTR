"use client";

import { useTranslations } from "next-intl";

import type { Mode } from "@/lib/agent/tools";

/** What each NeuralGTR Code permission mode is called, and one line on what it does. */
export function useModeText(): Record<Mode, { label: string; hint: string }> {
  const t = useTranslations("code.modes");
  return {
    ask: { label: t("ask"), hint: t("askHint") },
    "auto-edit": { label: t("autoEdit"), hint: t("autoEditHint") },
    "full-auto": { label: t("fullAuto"), hint: t("fullAutoHint") },
    plan: { label: t("plan"), hint: t("planHint") },
  };
}
