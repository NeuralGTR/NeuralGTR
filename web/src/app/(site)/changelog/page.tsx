import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import { EntrySections, FeedLink, ReleaseDate } from "@/components/site/changelog";
import { JsonLd } from "@/components/site/json-ld";
import { PageHero, SiteIcon, wrap } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { CHANGELOG, entryPath, FEED_PATHS } from "@/lib/changelog/changelog";
import { itemListLd } from "@/lib/changelog/json-ld";
import { absoluteUrl } from "@/lib/site-url";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("changelog");
  const feed = t("feedTitle");
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
    alternates: {
      canonical: absoluteUrl("/changelog"),
      types: {
        "application/rss+xml": [{ url: absoluteUrl(FEED_PATHS.rss), title: feed }],
        "application/atom+xml": [{ url: absoluteUrl(FEED_PATHS.atom), title: feed }],
      },
    },
    openGraph: { type: "website", url: absoluteUrl("/changelog"), title: t("feedTitle"), description: t("metaDescription"), siteName: "NeuralGTR" },
    twitter: { card: "summary_large_image", title: t("feedTitle"), description: t("metaDescription") },
  };
}

/**
 * /changelog: every release, newest first, the newest one in full (docs/product/web.md#changelog). Its breadcrumb (and
 * BreadcrumbList) comes from the site layout, as for every page in siteMap().
 */
export default function ChangelogPage() {
  const t = useTranslations("changelog");
  const [latest, ...older] = CHANGELOG;
  return (
    <>
      <JsonLd data={itemListLd(CHANGELOG, t("feedTitle"))} />
      <PageHero
        icon="bolt"
        eyebrow={t("eyebrow")}
        tint="sky"
        person="point"
        title={t("title")}
        actions={
          <>
            <FeedLink href={FEED_PATHS.rss}>{t("rss")}</FeedLink>
            <FeedLink href={FEED_PATHS.atom}>{t("atom")}</FeedLink>
          </>
        }
      >
        {t("intro")}
      </PageHero>
      <section className={`${wrap} pt-16 sm:pt-24`} aria-label={t("releases")}>
        <ol className="space-y-6">
          {[latest, ...older].map((e, i) => (
            <li key={e.slug}>
              <article className="site-box grid gap-4 p-6 sm:p-10 md:grid-cols-[11rem_1fr] md:gap-10">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-[var(--site-muted)] md:flex-col">
                  <ReleaseDate date={e.date} className="font-medium text-[var(--site-text)]" />
                  <span>{t("version", { version: e.version })}</span>
                </div>
                <div className="min-w-0">
                  <h2 className="site-display text-2xl text-balance sm:text-3xl">
                    <Link href={entryPath(e)} className="hover:underline">
                      {e.title}
                    </Link>
                  </h2>
                  <p className="mt-3 max-w-2xl leading-7 text-[var(--site-muted)] text-pretty">{e.summary}</p>
                  {i === 0 && (
                    <div className="mt-8">
                      <EntrySections entry={e} />
                    </div>
                  )}
                  <Link
                    href={entryPath(e)}
                    aria-label={t("readRelease", { title: e.title })}
                    className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"
                  >
                    {t("releaseNotes")} <SiteIcon name="arrow" size={2} />
                  </Link>
                </div>
              </article>
            </li>
          ))}
        </ol>
      </section>
      <EndCta />
    </>
  );
}
