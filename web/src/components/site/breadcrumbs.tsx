"use client";

import { useTranslations } from "next-intl";
import { SiteLink as Link } from "@/components/site/site-link";
import { usePathname } from "next/navigation";

import { absoluteUrl } from "@/lib/site-url";

import { wrap } from "./parts";
import type { SitePage } from "./site-map";

/** A page and the pages above it, home first: what the breadcrumbs show. Empty for a path that isn't a site page. */
export function trail<P extends Pick<SitePage, "path" | "parent">>(path: string, pages: P[]): P[] {
  const out: P[] = [];
  for (let p = pages.find((x) => x.path === path); p; p = p.parent ? pages.find((x) => x.path === p!.parent) : undefined) out.unshift(p);
  return out;
}

/**
 * The path to the page above its top (Home › Products › Desktop app), with the same trail as BreadcrumbList structured
 * data for search engines (docs/product/web.md#sitemap-and-sitelinks). Only on pages in siteMap(), never on the home page.
 * The layout passes the pages in, so the site's words stay on the server instead of in the page's script.
 */
export function Breadcrumbs({ pages }: { pages: Pick<SitePage, "path" | "label" | "parent">[] }) {
  const t = useTranslations("site.siteMap");
  const crumbs = trail(usePathname(), pages);
  if (crumbs.length < 2) return null;
  const data = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.label, item: absoluteUrl(c.path) })),
  };
  return (
    <nav aria-label={t("breadcrumb")} className={`${wrap} pt-4`}>
      {/* `<` escaped so a label can never close the tag. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-[var(--site-muted)]">
        {crumbs.map((c, i) => (
          <li key={c.path} className="flex items-center gap-1.5">
            {i > 0 && (
              <span aria-hidden className="opacity-60">
                ›
              </span>
            )}
            {i < crumbs.length - 1 ? (
              <Link href={c.path} className="rounded-sm hover:text-[var(--site-text)] hover:underline">
                {c.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-[var(--site-text)]">
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
