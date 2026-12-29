"use client";

import { useFormatter, useTranslations } from "next-intl";

import type { GiveState } from "@/lib/desktop/handover";

/** How moving to the new app stands, in a sentence for the user; null while nothing was started (docs/product/desktop.md#moving-to-the-native-app). */
export function useHandoverWords(): (s: GiveState) => string | null {
  const t = useTranslations("settings.handover");
  const format = useFormatter();
  return (s) => {
    switch (s.status) {
      case "off":
      case "idle":
      case "asking":
        return null;
      case "open":
        return t("open");
      case "giving":
        return t("giving", { items: s.items });
      case "done":
        return t("done");
      case "install":
        return t("install");
      case "kept":
        return t("kept", { date: format.dateTime(s.until, { dateStyle: "medium" }) });
      case "failed":
        return t("failed", { why: s.why });
    }
  };
}
