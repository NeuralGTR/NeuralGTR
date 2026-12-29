import type { AbstractIntlMessages } from "next-intl";

/**
 * The messages the website's and docs site's Client Components read (docs/product/i18n.md#what-each-page-loads). Those
 * pages get only these in the page, not every catalog: the rest of their words are rendered on the server. A client
 * component under app/[locale]/(site)/ or app/[locale]/docs/ that reads anything else fails website-messages.test.ts; add it here.
 */
export const WEBSITE_CLIENT_MESSAGES = [
  "ui.icons",
  "common.languageMenu",
  "site.phoneMenu",
  "site.themeSwitch",
  "site.analyticsChoice",
  "site.scenes",
  "site.siteMap",
  "docs.site",
  "docs.search",
] as const;

/** The parts of a catalog at these dotted paths (`"site.phoneMenu"`), in the same shape. */
export function pickMessages(messages: AbstractIntlMessages, paths: readonly string[]): AbstractIntlMessages {
  const out: AbstractIntlMessages = {};
  for (const path of paths) {
    const keys = path.split(".");
    let from: AbstractIntlMessages | string | undefined = messages;
    for (const k of keys) from = typeof from === "object" ? from[k] : undefined;
    if (from === undefined) continue;
    let to = out;
    for (const k of keys.slice(0, -1)) to = (to[k] ??= {}) as AbstractIntlMessages;
    to[keys[keys.length - 1]] = from;
  }
  return out;
}
