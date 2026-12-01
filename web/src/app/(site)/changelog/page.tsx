import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PillLink, ReleaseDate, ReleaseNotes, ReleaseTags } from "@/components/site/changelog";
import { JsonLd } from "@/components/site/json-ld";
import { Eyebrow, lead, SiteIcon, wrap } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { FEED_PATHS, latestRelease, releasePath, releasesUrl, summaryOf } from "@/lib/changelog/changelog";
import { itemListLd } from "@/lib/changelog/json-ld";
import { loadReleases } from "@/lib/server/changelog";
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
    openGraph: { type: "website", url: absoluteUrl("/changelog"), title: feed, description: t("metaDescription"), siteName: "NeuralGTR" },
    twitter: { card: "summary_large_image", title: feed, description: t("metaDescription") },
  };
}

/**
 * /changelog: NeuralGTR's GitHub Releases, newest first, the newest one with its notes in full
 * (docs/product/web.md#changelog). With no release yet it says so; when GitHub can't be reached it says that instead.
 * Its breadcrumb (and BreadcrumbList) comes from the site layout, as for every page in siteMap().
 */
export default async function ChangelogPage() {
  const t = await getTranslations("changelog");
  const list = await loadReleases();
  const releases = list.status === "ok" ? list.releases : [];
  const latest = latestRelease(releases);
  const github = releasesUrl();
  return (
    <>
      {releases.length > 0 && <JsonLd data={itemListLd(releases, t("feedTitle"))} />}
      <header className={`${wrap} pt-10 sm:pt-16`}>
        <Eyebrow>
          <SiteIcon name="bolt" size={2} /> {t("eyebrow")}
        </Eyebrow>
        <h1 className="site-display mt-4 text-[2.5rem] text-balance sm:text-6xl">{t("title")}</h1>
        <p className={lead}>{t("intro")}</p>
        <div className="mt-8 flex flex-wrap gap-2">
          {github && (
            <PillLink href={github} icon="github">
              {t("onGithub")}
            </PillLink>
          )}
          <PillLink href={FEED_PATHS.rss} icon="feed">
            {t("rss")}
          </PillLink>
          <PillLink href={FEED_PATHS.atom} icon="feed">
            {t("atom")}
          </PillLink>
        </div>
      </header>

      <section className={`${wrap} pt-14 sm:pt-20`} aria-label={t("releases")}>
        {releases.length === 0 ? (
          <div className="site-box flex max-w-3xl flex-col items-start gap-4 p-8 sm:p-10">
            <span className="grid size-12 place-items-center rounded-full bg-[var(--site-fill)]">
              <SiteIcon name="bolt" size={2.5} />
            </span>
            <h2 className="site-display text-2xl sm:text-3xl">{list.status === "ok" ? t("emptyTitle") : t("unavailableTitle")}</h2>
            <p className="max-w-xl leading-7 text-[var(--site-muted)] text-pretty">
              {list.status === "ok" ? t("emptyBody") : t("unavailableBody")}
            </p>
          </div>
        ) : (
          <ol className="border-t border-[var(--site-line)]">
            {releases.map((r, i) => (
              <li key={r.tag} className="grid gap-4 border-b border-[var(--site-line)] py-10 sm:py-14 md:grid-cols-[12rem_1fr] md:gap-12">
                <div className="flex flex-wrap items-center gap-3 text-sm md:sticky md:top-24 md:flex-col md:items-start md:self-start">
                  <ReleaseDate date={r.date} className="font-medium" />
                  <ReleaseTags release={r} latest={r === latest} />
                </div>
                <article className="min-w-0 max-w-3xl">
                  <h2 className="site-display text-2xl text-balance sm:text-3xl">
                    <Link href={releasePath(r)} className="hover:underline">
                      {r.title}
                    </Link>
                  </h2>
                  {i === 0 ? (
                    <div className="mt-6">{r.notes ? <ReleaseNotes notes={r.notes} /> : <p className="text-[var(--site-muted)]">{t("noNotes")}</p>}</div>
                  ) : (
                    summaryOf(r) && <p className="mt-3 leading-7 text-[var(--site-muted)] text-pretty">{summaryOf(r)}</p>
                  )}
                  <Link
                    href={releasePath(r)}
                    aria-label={t("readRelease", { title: r.title })}
                    className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"
                  >
                    {t("readNotes")} <SiteIcon name="arrow" size={2} />
                  </Link>
                </article>
              </li>
            ))}
          </ol>
        )}
      </section>
      <EndCta />
    </>
  );
}
