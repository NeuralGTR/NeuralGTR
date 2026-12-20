import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { SiteLink as Link } from "@/components/site/site-link";
import { Suspense } from "react";

import { AnalyticsBeacon } from "@/components/analytics/analytics-beacon";
import { DocsMobileBar, DocsSidebar, Groups, type NavGroup } from "@/components/docs/docs-nav";
import { DocsSearch } from "@/components/docs/docs-search";
import { AnalyticsChoice } from "@/components/site/analytics-choice";
import { LanguageSwitch } from "@/components/site/language-switch";
import { ThemeSwitch } from "@/components/site/theme-switch";
import { LogoLockup } from "@/components/ui/icons";
import { docsBase, siteHome } from "@/lib/docs/links";
import { DOC_SECTIONS } from "@/lib/docs/pages";
import { publishedDocs, sectionLabels } from "@/lib/server/docs/live";
import type { Locale } from "@/messages/locales";
import "@/components/docs/docs.css";

/**
 * The docs site (docs/product/docs-site.md#pages): a header with search, the pages' list on the left, the page, and
 * its contents on the right on wide screens; on narrower ones the list opens from a Menu bar under the header.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("docs.site");
  return {
    title: {
      template: `%s · ${t("documentation")}`,
      default: t("documentation"),
    },
  };
}

export default async function DocsLayout({ children }: LayoutProps<"/[locale]/docs">) {
  const t = await getTranslations("docs.site");
  const locale = (await getLocale()) as Locale;
  const pages = await publishedDocs();
  const labels = sectionLabels(locale);
  const base = docsBase();
  const home = siteHome();
  const groups: NavGroup[] = DOC_SECTIONS.map((id) => ({
    id,
    label: labels[id],
    pages: pages
      .filter((p) => p.section === id)
      .map((p) => ({ slug: p.slug, title: p.title })),
  })).filter((g) => g.pages.length);
  return (
    <div className="docs flex min-h-dvh flex-col overflow-x-clip">
      <a
        href="#docs-main"
        className="docs-button sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50"
      >
        {t("skipToContent")}
      </a>
      <header className="docs-header sticky top-0 z-30">
        <div className="mx-auto flex h-full w-full max-w-[90rem] items-center gap-3 px-4 sm:px-6 lg:px-8">
          <Link
            href={base || "/"}
            aria-label={t("home")}
            className="flex shrink-0 items-center gap-2.5"
          >
            <LogoLockup height={22} />
            <span className="hidden rounded-md bg-[var(--d-hover)] px-1.5 py-0.5 text-[0.8rem] font-medium text-[var(--d-muted)] sm:inline">
              {t("docs")}
            </span>
          </Link>
          <div className="ml-auto min-w-0 flex-1 sm:max-w-sm lg:ml-10 lg:max-w-md">
            <DocsSearch base={base} sectionLabels={labels} />
          </div>
          <nav className="ml-auto hidden shrink-0 items-center gap-1 md:flex">
            <a href={home} className="docs-quiet">
              {t("mainSite")}
            </a>
            <a href={`${home}app`} className="docs-button">
              {t("openTheApp")}
            </a>
          </nav>
        </div>
      </header>
      {/* The nav reads the address; a page made in the console after the build only knows it at request time. */}
      <Suspense fallback={<div className="h-11 border-b border-[var(--d-line)] lg:hidden" />}>
        <DocsMobileBar groups={groups} base={base} />
      </Suspense>
      <div className="mx-auto flex w-full max-w-[90rem] flex-1">
        <aside className="hidden w-[17rem] shrink-0 border-r border-[var(--d-line)] lg:block">
          <div className="docs-sidebar sticky top-[var(--d-header)] h-[calc(100dvh-var(--d-header))] overflow-y-auto py-8 pl-8 pr-5">
            <Suspense fallback={<Groups groups={groups} base={base} slug={null} />}>
              <DocsSidebar groups={groups} base={base} />
            </Suspense>
          </div>
        </aside>
        <main
          id="docs-main"
          className="min-w-0 flex-1 px-4 pb-20 pt-8 sm:px-6 lg:px-12 lg:pt-12"
        >
          {children}
        </main>
      </div>
      <footer className="border-t border-[var(--d-line)]">
        <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-4 px-4 py-6 text-sm text-[var(--d-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <LogoLockup height={18} />
            <a href={home} className="hover:text-[var(--d-text)]">
              {t("mainSite")}
            </a>
            <a href={`${home}app`} className="hover:text-[var(--d-text)]">
              {t("openTheApp")}
            </a>
            <AnalyticsChoice className="hover:text-[var(--d-text)]" policyHref={`${home}privacy-policy`} />
          </div>
          <div className="flex items-center gap-3">
            <LanguageSwitch tone="border-[var(--d-line)] text-[var(--d-muted)] hover:text-[var(--d-text)]" />
            <ThemeSwitch />
          </div>
        </div>
      </footer>
      <AnalyticsBeacon />
    </div>
  );
}
