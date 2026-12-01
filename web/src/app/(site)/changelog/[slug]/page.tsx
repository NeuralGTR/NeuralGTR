import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PillLink, ReleaseDate, ReleaseNotes, ReleaseTags } from "@/components/site/changelog";
import { JsonLd } from "@/components/site/json-ld";
import { SiteIcon, wrap } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { FEED_PATHS, latestRelease, releasePath, summaryOf } from "@/lib/changelog/changelog";
import { breadcrumbLd, postingLd } from "@/lib/changelog/json-ld";
import { releasesOrNone } from "@/lib/server/changelog";
import { absoluteUrl } from "@/lib/site-url";

/**
 * The releases there are at build time; a newer one renders on its first visit. Cache Components needs at least one
 * param, so with no release yet a placeholder stands in (it renders the 404 page).
 */
export async function generateStaticParams() {
  const releases = await releasesOrNone();
  return releases.length ? releases.map((r) => ({ slug: r.tag })) : [{ slug: "none" }];
}

const releaseOf = async (slug: string) => (await releasesOrNone()).find((r) => r.tag === decodeURIComponent(slug));

export async function generateMetadata({ params }: PageProps<"/changelog/[slug]">): Promise<Metadata> {
  const release = await releaseOf((await params).slug);
  if (!release) return {};
  const t = await getTranslations("changelog");
  const url = absoluteUrl(releasePath(release));
  const shared = t("entryMetaTitle", { title: release.title });
  const description = summaryOf(release) || t("feedNoNotes", { tag: release.tag });
  const image = { url: absoluteUrl(`${releasePath(release)}/og.png`), width: 1200, height: 630, alt: shared };
  const feed = t("feedTitle");
  return {
    title: release.title,
    description,
    alternates: {
      canonical: url,
      types: {
        "application/rss+xml": [{ url: absoluteUrl(FEED_PATHS.rss), title: feed }],
        "application/atom+xml": [{ url: absoluteUrl(FEED_PATHS.atom), title: feed }],
      },
    },
    // The picture is og.png/route.tsx beside this page; the site layout adds " · NeuralGTR" to the title.
    openGraph: { type: "article", url, title: shared, description, siteName: "NeuralGTR", publishedTime: release.date, section: t("eyebrow"), images: [image] },
    twitter: { card: "summary_large_image", title: shared, description, images: [image] },
  };
}

/** /changelog/<tag>: one release and its notes on its own page, so it can be linked, shared and found (docs/product/web.md#changelog). */
export default async function ReleasePage({ params }: PageProps<"/changelog/[slug]">) {
  const { slug } = await params;
  const releases = await releasesOrNone();
  const release = releases.find((r) => r.tag === decodeURIComponent(slug));
  if (!release) notFound();
  const t = await getTranslations("changelog");
  const at = releases.indexOf(release);
  const newer = releases[at - 1];
  const older = releases[at + 1];
  const crumb = "rounded-sm hover:text-[var(--site-text)] hover:underline";
  return (
    <>
      <JsonLd data={postingLd(release)} />
      <JsonLd data={breadcrumbLd(t("home"), t("eyebrow"), release)} />
      <article className={`${wrap} pt-4`}>
        {/* Releases aren't in siteMap(), so the layout's breadcrumb skips them; this one matches it (breadcrumbs.tsx). */}
        <nav aria-label={t("breadcrumb")}>
          <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-[var(--site-muted)]">
            <li>
              <Link href="/" className={crumb}>
                {t("home")}
              </Link>
            </li>
            <li aria-hidden className="opacity-60">
              ›
            </li>
            <li>
              <Link href="/changelog" className={crumb}>
                {t("eyebrow")}
              </Link>
            </li>
            <li aria-hidden className="opacity-60">
              ›
            </li>
            <li aria-current="page" className="min-w-0 truncate text-[var(--site-text)]">
              {release.title}
            </li>
          </ol>
        </nav>
        <header className="mt-10 max-w-3xl">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <ReleaseDate date={release.date} className="font-medium" />
            <ReleaseTags release={release} latest={release === latestRelease(releases)} />
          </div>
          <h1 className="site-display mt-5 text-[2.25rem] text-balance sm:text-6xl">{release.title}</h1>
          <div className="mt-8">
            <PillLink href={release.url} icon="github">
              {t("viewOnGithub")}
            </PillLink>
          </div>
        </header>
        <div className="mt-12 max-w-3xl border-t border-[var(--site-line)] pt-12">
          {release.notes ? <ReleaseNotes notes={release.notes} /> : <p className="text-[var(--site-muted)]">{t("noNotes")}</p>}
        </div>
        <nav aria-label={t("pagination")} className="mt-16 grid max-w-3xl gap-3 sm:grid-cols-2">
          {newer ? (
            <Link href={releasePath(newer)} className="site-box flex flex-col gap-1 p-5 hover:bg-[var(--site-fill)]">
              <span className="text-sm text-[var(--site-muted)]">{t("newer")}</span>
              <span className="font-medium text-pretty">{newer.title}</span>
            </Link>
          ) : (
            <span className="hidden sm:block" />
          )}
          {older && (
            <Link href={releasePath(older)} className="site-box flex flex-col gap-1 p-5 hover:bg-[var(--site-fill)] sm:text-right">
              <span className="text-sm text-[var(--site-muted)]">{t("older")}</span>
              <span className="font-medium text-pretty">{older.title}</span>
            </Link>
          )}
        </nav>
        <p className="mt-8">
          <Link href="/changelog" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline">
            <SiteIcon name="arrow" size={2} className="rotate-180" /> {t("allReleases")}
          </Link>
        </p>
      </article>
      <EndCta />
    </>
  );
}
