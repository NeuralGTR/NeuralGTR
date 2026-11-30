import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { EntrySections, ReleaseDate } from "@/components/site/changelog";
import { JsonLd } from "@/components/site/json-ld";
import { Eyebrow, lead, SiteIcon, wrap } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { CHANGELOG, entryBySlug, entryPath, FEED_PATHS, lastModified } from "@/lib/changelog/changelog";
import { breadcrumbLd, postingLd } from "@/lib/changelog/json-ld";
import { absoluteUrl } from "@/lib/site-url";

export function generateStaticParams() {
  return CHANGELOG.map((e) => ({ slug: e.slug }));
}

export async function generateMetadata({ params }: PageProps<"/changelog/[slug]">): Promise<Metadata> {
  const entry = entryBySlug((await params).slug);
  if (!entry) return {};
  const t = await getTranslations("changelog");
  const url = absoluteUrl(entryPath(entry));
  const title = entry.title;
  const shared = t("entryMetaTitle", { title });
  const image = { url: absoluteUrl(`${entryPath(entry)}/og.png`), width: 1200, height: 630, alt: shared };
  const feed = t("feedTitle");
  return {
    title,
    description: entry.summary,
    alternates: {
      canonical: url,
      types: {
        "application/rss+xml": [{ url: absoluteUrl(FEED_PATHS.rss), title: feed }],
        "application/atom+xml": [{ url: absoluteUrl(FEED_PATHS.atom), title: feed }],
      },
    },
    // The picture is og.png/route.tsx beside this page; the site layout adds " · NeuralGTR" to the title.
    openGraph: {
      type: "article",
      url,
      title: shared,
      description: entry.summary,
      siteName: "NeuralGTR",
      publishedTime: entry.date,
      modifiedTime: lastModified(entry),
      section: t("eyebrow"),
      images: [image],
    },
    twitter: { card: "summary_large_image", title: shared, description: entry.summary, images: [image] },
  };
}

/** /changelog/<slug>: one release on its own page, so it can be linked, shared and found (docs/product/web.md#changelog). */
export default async function ChangelogEntryPage({ params }: PageProps<"/changelog/[slug]">) {
  const { slug } = await params;
  const entry = entryBySlug(slug);
  if (!entry) notFound();
  const t = await getTranslations("changelog");
  const at = CHANGELOG.indexOf(entry);
  const newer = CHANGELOG[at - 1];
  const older = CHANGELOG[at + 1];
  const crumb = "rounded-sm hover:text-[var(--site-text)] hover:underline";
  return (
    <>
      <JsonLd data={postingLd(entry)} />
      <JsonLd data={breadcrumbLd(t("home"), t("eyebrow"), entry)} />
      <article className={`${wrap} pt-4`}>
        {/* Entries aren't in siteMap(), so the layout's breadcrumb skips them; this one matches it (breadcrumbs.tsx). */}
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
              {entry.title}
            </li>
          </ol>
        </nav>
        <header className="mt-10 max-w-3xl">
          <Eyebrow>
            <ReleaseDate date={entry.date} /> · {t("version", { version: entry.version })}
          </Eyebrow>
          <h1 className="site-display mt-4 text-[2.25rem] text-balance sm:text-6xl">{entry.title}</h1>
          <p className={lead}>{entry.summary}</p>
        </header>
        {entry.image && (
          <Image
            src={entry.image.src}
            alt={entry.image.alt}
            width={entry.image.width}
            height={entry.image.height}
            className="site-box mt-12 h-auto w-full max-w-4xl p-0!"
          />
        )}
        <div className="mt-12 max-w-3xl border-t border-[var(--site-line)] pt-12">
          <EntrySections entry={entry} />
        </div>
        <nav aria-label={t("pagination")} className="mt-16 grid max-w-3xl gap-3 sm:grid-cols-2">
          {newer ? (
            <Link href={entryPath(newer)} className="site-box flex flex-col gap-1 p-5 hover:bg-[var(--site-fill)]">
              <span className="text-sm text-[var(--site-muted)]">{t("newer")}</span>
              <span className="font-medium text-pretty">{newer.title}</span>
            </Link>
          ) : (
            <span className="hidden sm:block" />
          )}
          {older && (
            <Link href={entryPath(older)} className="site-box flex flex-col gap-1 p-5 hover:bg-[var(--site-fill)] sm:text-right">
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
