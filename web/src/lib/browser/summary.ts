import { formatter, translator } from "@/lib/i18n/core";

import type { BrowserLinkStatus } from "./link";

/** How the link to the user's browser is, in one sentence (Settings → Code → Browser extension). */
export function browserSummary(s: BrowserLinkStatus): string {
  const t = translator("settings");
  if (s.error) return s.error;
  if (s.connected.length) return t("browserExtension.summary.connected", { browsers: formatter().list(s.connected.map((c) => `${c.browser} ${c.version}`.trim()), "and") });
  if (s.paired) return t("browserExtension.summary.paired", { count: s.paired });
  return s.account ? t("browserExtension.summary.notConnected") : t("browserExtension.summary.notPaired");
}
