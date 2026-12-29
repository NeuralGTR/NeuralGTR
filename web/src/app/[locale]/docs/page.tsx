import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { SiteLink as Link } from "@/components/site/site-link";

import { DocJsonLd } from "@/components/docs/doc-json-ld";
import { SECTION_ICONS } from "@/components/docs/section-icons";
import { SiteIcon, type SiteIconName } from "@/components/site/parts";
import { docsBase, docsHref } from "@/lib/docs/links";
import { DOC_SECTIONS } from "@/lib/docs/pages";
import { docsPageUrl, docsUrl } from "@/lib/docs/url";
import { languageAlternates, localePath } from "@/lib/i18n/routing";
import { docsIn, sectionLabels } from "@/lib/server/docs/live";
import type { Locale } from "@/messages/locales";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("docs.site");
  const url = docsUrl() + localePath((await getLocale()) as Locale, "/");
  return {
    title: { absolute: t("metaTitle") },
    description: t("metaDescription"),
    alternates: { canonical: url, languages: languageAlternates("/", (p) => docsUrl() + p) },
    openGraph: {
      type: "website",
      url,
      title: t("metaTitle"),
      description: t("metaDescription"),
      siteName: t("documentation"),
    },
    twitter: {
      card: "summary_large_image",
      title: t("metaTitle"),
      description: t("metaDescription"),
    },
  };
}

/** The home's first cards: the pages most people need first. */
const FEATURED: { slug: string; icon: SiteIconName }[] = [
  { slug: "getting-started", icon: "play" },
  { slug: "local-models", icon: "computer" },
  { slug: "providers", icon: "key" },
];

/** The docs home: what the docs cover and every page, by section. */
export default async function DocsHome() {
  const t = await getTranslations("docs.site");
  const locale = (await getLocale()) as Locale;
  const pages = await docsIn(locale);
  const labels = sectionLabels(locale);
  const base = docsBase();
  const start = FEATURED.flatMap((f) =>
    pages.filter((p) => p.slug === f.slug).map((p) => ({ ...p, icon: f.icon })),
  );
  return (
    <div className="max-w-6xl">
      <DocJsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: t("documentation"),
          url: docsPageUrl(null),
          description: t("metaDescription"),
        }}
      />
      <p className="text-[0.8125rem] font-medium text-[var(--d-muted)]">
        {t("docs")}
      </p>
      <h1 className="mt-2 text-[2.25rem] font-semibold leading-[1.1] tracking-[-0.03em] text-balance sm:text-5xl">
        {t("documentation")}
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-[1.65] text-[var(--d-muted)] text-pretty">
        {t("heroLead")}
      </p>
      {start.length > 0 && (
        <section aria-labelledby="docs-start" className="mt-12">
          <h2 id="docs-start" className="text-sm font-semibold">
            {t("startHere")}
          </h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {start.map((p) => (
              <li key={p.slug}>
                <Link
                  href={docsHref(p.slug, base)}
                  className="docs-card group flex h-full flex-col p-5"
                >
                  <span className="docs-icon-tile">
                    <SiteIcon name={p.icon} size={2.25} />
                  </span>
                  <span className="mt-4 font-semibold">{p.title}</span>
                  <span className="mt-1.5 text-sm leading-6 text-[var(--d-muted)]">
                    {p.description}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="docs-topics" className="mt-14">
        <h2 id="docs-topics" className="text-sm font-semibold">
          {t("allSections")}
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {DOC_SECTIONS.map((s) => {
            const inSection = pages.filter((p) => p.section === s);
            if (!inSection.length) return null;
            return (
              <section
                key={s}
                aria-labelledby={`section-${s}`}
                className="rounded-xl border border-[var(--d-line)] p-5"
              >
                <div className="flex items-center gap-3">
                  <span className="docs-icon-tile">
                    <SiteIcon name={SECTION_ICONS[s]} size={2.25} />
                  </span>
                  <div className="min-w-0">
                    <h3 id={`section-${s}`} className="font-semibold">
                      {labels[s]}
                    </h3>
                    <p className="text-[0.8125rem] text-[var(--d-muted)]">
                      {t("pagesIn", { count: inSection.length })}
                    </p>
                  </div>
                </div>
                <ul className="mt-4 space-y-0.5">
                  {inSection.map((p) => (
                    <li key={p.slug}>
                      <Link
                        href={docsHref(p.slug, base)}
                        className="-mx-2 flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm text-[var(--d-body)] hover:bg-[var(--d-hover)] hover:text-[var(--d-text)]"
                      >
                        <span className="min-w-0 truncate">{p.title}</span>
                        <SiteIcon
                          name="arrow"
                          size={1.5}
                          className="shrink-0 text-[var(--d-faint)]"
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </section>
    </div>
  );
}
