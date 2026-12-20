import { useLocale } from "next-intl";
import Link from "next/link";
import type { ComponentProps } from "react";

import { isAppPage, isPagePath, localePath } from "@/lib/i18n/routing";
import type { Locale } from "@/messages/locales";

/**
 * `next/link` for the website and the docs site: a link to one of their pages stays in the page's language
 * (`/features` on a German page goes to `/de/features`; lib/i18n/routing.ts). Links to the app, files and other sites
 * are left as they are. Works in Server and Client Components.
 */
export function SiteLink({ href, ...props }: ComponentProps<typeof Link>) {
  const locale = useLocale() as Locale;
  return <Link href={typeof href === "string" ? sitePageHref(locale, href) : href} {...props} />;
}

/** A website or docs address in a locale; anything that isn't one of their pages is returned as it is. */
export function sitePageHref(locale: Locale, href: string): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const path = href.split(/[?#]/)[0];
  return isPagePath(path) && !isAppPage(path) ? localePath(locale, path) + href.slice(path.length) : href;
}
