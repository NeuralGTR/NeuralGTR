import { useFormatter, useTranslations } from "next-intl";

import { LEGAL_VERSION } from "@/lib/legal";
import { CONTACT_EMAIL, contactHref } from "@/lib/site";

import { MoreLink, SiteIcon, wrap } from "./parts";

/**
 * A legal page (/terms, /privacy-policy): a tinted top with the title, date and intro, then the numbered sections with
 * their list beside them (sticky on wide screens, a fold-out list on phones). Plain text in the `site.legal` catalog,
 * so it reads well on phones and to crawlers.
 */
export function LegalPage({ page, title, intro, sections }: { page: "terms" | "privacy"; title: string; intro: string; sections: { title: string; body: string }[] }) {
  const t = useTranslations("site.legal");
  const format = useFormatter();
  const id = (i: number) => `section-${i + 1}`;
  const date = format.dateTime(new Date(`${LEGAL_VERSION}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" });
  const list = (
    <ol className="space-y-0.5 text-sm">
      {sections.map((s, i) => (
        <li key={s.title}>
          <a href={`#${id(i)}`} className="flex gap-3 rounded-lg px-3 py-2 text-[var(--site-muted)] hover:bg-[var(--site-fill)] hover:text-[var(--site-text)]">
            <span className="w-5 shrink-0 text-right tabular-nums">{i + 1}</span>
            <span>{s.title}</span>
          </a>
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <section className={`${wrap} pt-6 sm:pt-10`}>
        <div data-tint={page === "terms" ? "sand" : "sage"} className="site-box px-6 py-8 sm:px-12 sm:py-12">
          <span className="flex size-10 items-center justify-center rounded-full bg-[var(--site-bg)]">
            <SiteIcon name={page === "terms" ? "doc" : "shield"} size={2.5} />
          </span>
          <h1 className="site-display mt-6 text-[2.25rem] text-balance sm:text-5xl">{title}</h1>
          <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--site-bg)] px-3 py-1 text-sm text-[var(--site-muted)]">
            {t("updated", { date })}
          </p>
          <p className="mt-5 max-w-2xl text-base leading-7 text-pretty sm:text-lg sm:leading-8">{intro}</p>
        </div>
      </section>

      <div className={`${wrap} grid gap-10 pt-10 pb-20 sm:pb-28 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-16 lg:pt-14`}>
        <aside className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto">
          <details className="site-box group p-2 lg:hidden">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              {t("contents")}
              <span aria-hidden className="transition-transform group-open:rotate-90">
                <SiteIcon name="arrow" size={2} />
              </span>
            </summary>
            <nav aria-label={t("contents")} className="pt-1 pb-2">
              {list}
            </nav>
          </details>
          <nav aria-label={t("contents")} className="hidden lg:block">
            <h2 className="px-3 pb-3 text-xs font-semibold tracking-wide text-[var(--site-muted)] uppercase">{t("contents")}</h2>
            {list}
          </nav>
        </aside>

        <div className="min-w-0 max-w-[44rem]">
          {sections.map((s, i) => (
            <section key={s.title} id={id(i)} className="scroll-mt-24 border-b border-[var(--site-line)] py-8 first:pt-0 sm:py-10">
              <h2 className="flex items-baseline gap-4 text-xl font-semibold sm:text-2xl">
                <span aria-hidden className="text-base font-medium text-[var(--site-muted)] tabular-nums">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="sr-only">{i + 1}. </span>
                {s.title}
              </h2>
              <p className="mt-4 text-[17px] leading-8 text-[var(--site-muted)] text-pretty sm:pl-10">{s.body}</p>
            </section>
          ))}

          <div className="site-box mt-12 flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
            <p className="flex items-center gap-3 text-sm">
              <SiteIcon name="mail" size={2.5} />
              <span>
                {t.rich("questions", {
                  email: () => (
                    <a href={contactHref(title)} className="underline underline-offset-4">
                      {CONTACT_EMAIL}
                    </a>
                  ),
                })}
              </span>
            </p>
            <MoreLink href={page === "terms" ? "/privacy-policy" : "/terms"}>{page === "terms" ? t("readPrivacyPolicy") : t("readTerms")}</MoreLink>
          </div>
        </div>
      </div>
    </>
  );
}
