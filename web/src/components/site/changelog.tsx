import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { parseInline, SECTION_ORDER, type ChangelogEntry } from "@/lib/changelog/changelog";

/** Pieces of the changelog pages (app/(site)/changelog/, docs/product/web.md#changelog). */

/** An entry's item with its `**bold**` and `` `code` `` runs. */
export function InlineText({ text }: { text: string }) {
  return parseInline(text).map((r, i) =>
    r.kind === "strong" ? (
      <b key={i}>{r.text}</b>
    ) : r.kind === "code" ? (
      <code key={i} className="rounded-md bg-[var(--site-fill)] px-1.5 py-0.5 font-mono text-[0.9em] break-words">
        {r.text}
      </code>
    ) : (
      r.text
    ),
  );
}

/**
 * A release date in a `<time>` element. Shown at noon UTC so the day is the same in every time zone (releases
 * have no time of day); `datetime` carries the date as written.
 */
export function ReleaseDate({ date, className = "" }: { date: string; className?: string }) {
  const format = useFormatter();
  return (
    <time dateTime={date} className={className}>
      {format.dateTime(new Date(`${date}T12:00:00Z`), "short")}
    </time>
  );
}

/** The release's sections (New, Improved, Fixed), each a heading and a list. */
export function EntrySections({ entry }: { entry: ChangelogEntry }) {
  const t = useTranslations("changelog");
  const heading = { new: t("sections.new"), improved: t("sections.improved"), fixed: t("sections.fixed") };
  return (
    <div className="space-y-10">
      {SECTION_ORDER.map((kind) => {
        const items = entry.sections[kind];
        if (!items?.length) return null;
        return (
          <section key={kind} aria-labelledby={`section-${kind}`}>
            <h2 id={`section-${kind}`} className="flex items-center gap-2 text-sm font-semibold tracking-wide text-[var(--site-muted)] uppercase">
              <span aria-hidden className="size-2 rounded-full bg-[var(--site-text)]" />
              {heading[kind]}
            </h2>
            <ul className="mt-4 space-y-3">
              {items.map((item) => (
                <li key={item} className="flex gap-3 text-[15px] leading-7 sm:text-base">
                  <span aria-hidden className="mt-3 size-1.5 shrink-0 rounded-full bg-[var(--site-line-strong)]" />
                  <span className="min-w-0">
                    <InlineText text={item} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** A small pill link, for the feeds. */
export function FeedLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="site-btn site-ghost min-h-10! px-4! text-sm!">
      <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M3 3a10 10 0 0 1 10 10M3 7.5A5.5 5.5 0 0 1 8.5 13" />
        <circle cx="3.5" cy="12.5" r="1" fill="currentColor" stroke="none" />
      </svg>
      {children}
    </a>
  );
}
