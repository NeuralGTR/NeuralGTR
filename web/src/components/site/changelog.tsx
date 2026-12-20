import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { SOCIAL_MARK_GITHUB } from "@/components/site/social";
import type { Release } from "@/lib/changelog/changelog";

/** Pieces of the changelog pages (app/[locale]/(site)/changelog/, docs/product/web.md#changelog). */

/**
 * A release date in a `<time>` element. Shown at noon UTC so the day is the same in every time zone; `datetime`
 * carries the date as published.
 */
export function ReleaseDate({ date, className = "" }: { date: string; className?: string }) {
  const format = useFormatter();
  return (
    <time dateTime={date} className={className}>
      {format.dateTime(new Date(`${date}T12:00:00Z`), "short")}
    </time>
  );
}

/** The release's tag as a small mono pill, with **Latest** or **Pre-release** beside it. */
export function ReleaseTags({ release, latest }: { release: Release; latest: boolean }) {
  const t = useTranslations("changelog");
  const pill = "inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium";
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className={`${pill} border border-[var(--site-line)] font-mono`}>{release.tag}</span>
      {latest && <span className={`${pill} bg-[var(--site-text)] text-[var(--site-bg)]`}>{t("latest")}</span>}
      {release.prerelease && <span className={`${pill} bg-[var(--site-fill)] text-[var(--site-muted)]`}>{t("prerelease")}</span>}
    </span>
  );
}

/**
 * A release's notes as written on GitHub: GitHub-flavoured Markdown with no raw HTML (it shows as nothing), headings
 * stepped down under the page's own, links opening on their site, and pictures as links (their hosts aren't ours).
 */
export function ReleaseNotes({ notes }: { notes: string }) {
  const components: Components = {
    h1: ({ node, ...p }) => (void node, <h3 {...p} />),
    h2: ({ node, ...p }) => (void node, <h3 {...p} />),
    h3: ({ node, ...p }) => (void node, <h4 {...p} />),
    h4: ({ node, ...p }) => (void node, <h4 {...p} />),
    a: ({ node, href = "", ...p }) => (void node, <a href={href} rel="noopener noreferrer nofollow" target="_blank" {...p} />),
    img: ({ node, src, alt }) => (
      void node,
      typeof src === "string" && src.startsWith("https://") ? (
        <a href={src} rel="noopener noreferrer nofollow" target="_blank">
          {alt || src}
        </a>
      ) : null
    ),
  };
  return (
    <div className="site-notes">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
        {notes}
      </ReactMarkdown>
    </div>
  );
}

/** A small pill link: the feeds, the releases on GitHub. */
export function PillLink({ href, icon, children }: { href: string; icon: "feed" | "github"; children: ReactNode }) {
  const external = href.startsWith("https://");
  return (
    <a
      href={href}
      {...(external ? { rel: "noopener noreferrer", target: "_blank" } : {})}
      className="site-btn site-ghost min-h-10! gap-2! px-4! text-sm!"
    >
      {icon === "github" ? (
        <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d={SOCIAL_MARK_GITHUB} />
        </svg>
      ) : (
        <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M3 3a10 10 0 0 1 10 10M3 7.5A5.5 5.5 0 0 1 8.5 13" />
          <circle cx="3.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      )}
      {children}
    </a>
  );
}
