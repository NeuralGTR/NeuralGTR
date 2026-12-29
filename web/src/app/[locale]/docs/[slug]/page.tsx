import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { SiteLink as Link } from "@/components/site/site-link";
import { notFound } from "next/navigation";

import { DocJsonLd } from "@/components/docs/doc-json-ld";
import { DocMarkdown } from "@/components/docs/doc-markdown";
import { DocsToc } from "@/components/docs/docs-toc";
import { SiteIcon } from "@/components/site/parts";
import { ChevronDownIcon } from "@/components/ui/icons";
import { docsBase, docsHref } from "@/lib/docs/links";
import { headingsOf, type ShownDocPage } from "@/lib/docs/pages";
import { neighbours } from "@/lib/docs/site-files";
import { docsUrl } from "@/lib/docs/url";
import { localePath } from "@/lib/i18n/routing";
import { contactHref } from "@/lib/site";
import { docsIn, sectionLabels } from "@/lib/server/docs/live";
import { repoPages, translatedPages } from "@/lib/server/docs/store";
import { DEFAULT_LOCALE, LOCALES, type Locale } from "@/messages/locales";

/**
 * The repository's pages are built ahead; a page made in the console renders on its first visit (the route may block
 * for it), then its data is cached.
 */
export const instant = false;

export function generateStaticParams() {
  const slugs = [...repoPages().keys()];
  return (slugs.length ? slugs : ["getting-started"]).map((slug) => ({ slug }));
}

/**
 * A page's address in a language. A page shown in English in another language (no translation yet) names the English
 * page as its canonical one, so search engines keep one copy; a translation is its own page.
 */
const pageUrl = (slug: string, locale: Locale) => docsUrl() + localePath(locale, `/${slug}`);

const translatedIn = (slug: string) => LOCALES.filter((l) => l === DEFAULT_LOCALE || translatedPages(l).has(slug));

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/docs/[slug]">): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const { slug } = await params;
  const page = (await docsIn(locale)).find((p) => p.slug === slug);
  if (!page) return {};
  const url = pageUrl(page.slug, page.lang as Locale);
  const languages: Record<string, string> = Object.fromEntries(translatedIn(page.slug).map((l) => [l, pageUrl(page.slug, l)]));
  languages["x-default"] = pageUrl(page.slug, DEFAULT_LOCALE);
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: url, languages },
    openGraph: {
      type: "article",
      url,
      title: page.title,
      description: page.description,
      ...(page.reviewed ? { modifiedTime: page.reviewed } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: page.title,
      description: page.description,
    },
  };
}

export default async function DocPageView({
  params,
}: PageProps<"/[locale]/docs/[slug]">) {
  const { slug } = await params;
  const locale = (await getLocale()) as Locale;
  const pages = await docsIn(locale);
  const page: ShownDocPage | undefined = pages.find((p) => p.slug === slug);
  if (!page) notFound();
  const t = await getTranslations("docs.site");
  const labels = sectionLabels(locale);
  const base = docsBase();
  const headings = headingsOf(page.body);
  const { prev, next } = neighbours(pages, slug);
  const url = pageUrl(slug, page.lang as Locale);
  // Not translated, or translated from an English page that has changed since (docs/product/docs-site.md#translations).
  const notice = locale === DEFAULT_LOCALE ? null : page.lang !== locale ? t("notTranslated") : page.outdated ? t("outdatedTranslation") : null;
  const sectionFirst = pages.find((p) => p.section === page.section)!;
  return (
    <div className="grid gap-12 xl:grid-cols-[minmax(0,1fr)_13.5rem]">
      <DocJsonLd
        data={[
          {
            "@context": "https://schema.org",
            "@type": "TechArticle",
            headline: page.title,
            description: page.description,
            url,
            mainEntityOfPage: url,
            inLanguage: page.lang,
            ...(page.reviewed ? { dateModified: page.reviewed } : {}),
            articleSection: labels[page.section],
            isPartOf: {
              "@type": "WebSite",
              name: t("documentation"),
              url: docsUrl() + localePath(locale, "/"),
            },
            publisher: { "@type": "Organization", name: "NeuralGTR" },
          },
          {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              {
                "@type": "ListItem",
                position: 1,
                name: t("docs"),
                item: docsUrl() + localePath(locale, "/"),
              },
              {
                "@type": "ListItem",
                position: 2,
                name: labels[page.section],
                item: pageUrl(sectionFirst.slug, locale),
              },
              { "@type": "ListItem", position: 3, name: page.title, item: url },
            ],
          },
        ]}
      />
      <article lang={page.lang} className="min-w-0 max-w-[46rem]">
        <nav
          aria-label={t("breadcrumb")}
          className="mb-3 hidden text-[0.8125rem] lg:block font-medium text-[var(--d-muted)]"
        >
          <ol className="flex flex-wrap items-center gap-1">
            <li>
              <Link
                href={docsHref(null, base)}
                className="hover:text-[var(--d-text)]"
              >
                {t("docs")}
              </Link>
            </li>
            <li aria-hidden className="opacity-50">
              <SiteIcon name="arrow" size={1.4} />
            </li>
            <li>
              <Link
                href={docsHref(sectionFirst.slug, base)}
                className="hover:text-[var(--d-text)]"
              >
                {labels[page.section]}
              </Link>
            </li>
          </ol>
        </nav>
        <h1 className="text-[2rem] font-semibold leading-[1.15] tracking-[-0.025em] text-balance sm:text-[2.5rem]">
          {page.title}
        </h1>
        <p className="mt-4 text-lg leading-[1.65] text-[var(--d-muted)] text-pretty">
          {page.description}
        </p>
        {notice && (
          <p
            role="note"
            className="mt-5 rounded-xl border border-[var(--d-line)] bg-[var(--d-subtle)] px-4 py-3 text-sm leading-6 text-[var(--d-muted)]"
          >
            {notice}{" "}
            {page.outdated && (
              // A plain link: SiteLink would keep the page's language, and this one leaves it for English.
              <a
                href={docsHref(slug, base)}
                hrefLang="en"
                className="font-medium text-[var(--d-text)] underline decoration-[var(--d-line-strong)] underline-offset-4 hover:decoration-[var(--d-text)]"
              >
                {t("readEnglish")}
              </a>
            )}
          </p>
        )}
        {page.reviewed && (
          <p className="mt-5 flex items-center gap-1.5 text-[0.8125rem] text-[var(--d-faint)]">
            <SiteIcon name="check" size={1.5} />
            {t("reviewed", { date: new Date(`${page.reviewed}T12:00:00Z`) })}
          </p>
        )}
        {headings.length > 2 && (
          <details className="docs-fold mt-7 rounded-xl border border-[var(--d-line)] xl:hidden">
            <summary className="flex min-h-11 items-center gap-3 px-4 text-sm font-medium">
              <span className="flex-1">{t("onThisPage")}</span>
              <span className="docs-chevron text-[var(--d-muted)] transition-transform">
                <ChevronDownIcon size={16} />
              </span>
            </summary>
            <div className="px-4 pb-4">
              <DocsToc headings={headings} label={t("onThisPage")} />
            </div>
          </details>
        )}
        <div className="docs-prose mt-9">
          <DocMarkdown
            body={page.body}
            base={base}
            anchorLabel={t("linkToSection")}
          />
        </div>
        <p className="mt-14 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-[var(--d-subtle)] px-4 py-3.5 text-sm text-[var(--d-muted)]">
          {t("editHelp")}
          <a
            href={contactHref(page.title)}
            className="font-medium text-[var(--d-text)] underline decoration-[var(--d-line-strong)] underline-offset-4 hover:decoration-[var(--d-text)]"
          >
            {t("contact")}
          </a>
        </p>
        {(prev || next) && (
          <nav
            aria-label={t("pageNav")}
            className="mt-6 grid gap-3 sm:grid-cols-2"
          >
            {prev ? (
              <Link
                href={docsHref(prev.slug, base)}
                className="docs-card group px-4 py-3.5"
              >
                <span className="flex items-center gap-1 text-[0.8125rem] text-[var(--d-muted)]">
                  <SiteIcon name="arrow" size={1.4} className="rotate-180" />
                  {t("previous")}
                </span>
                <span className="mt-1 block font-medium">{prev.title}</span>
              </Link>
            ) : (
              <span className="hidden sm:block" />
            )}
            {next && (
              <Link
                href={docsHref(next.slug, base)}
                className="docs-card group px-4 py-3.5 text-right"
              >
                <span className="flex items-center justify-end gap-1 text-[0.8125rem] text-[var(--d-muted)]">
                  {t("next")}
                  <SiteIcon name="arrow" size={1.4} />
                </span>
                <span className="mt-1 block font-medium">{next.title}</span>
              </Link>
            )}
          </nav>
        )}
      </article>
      {headings.length > 0 && (
        <aside className="hidden xl:block">
          <div className="sticky top-[calc(var(--d-header)+3rem)] max-h-[calc(100dvh-var(--d-header)-4rem)] overflow-y-auto">
            <DocsToc
              headings={headings}
              label={t("onThisPage")}
              title={t("onThisPage")}
            />
          </div>
        </aside>
      )}
    </div>
  );
}
