import { useFormatter, useTranslations } from "next-intl";

import { LEGAL_VERSION } from "@/lib/legal";
import { CONTACT_EMAIL, contactHref } from "@/lib/site";

import { Section } from "./parts";

/**
 * A legal page (/terms, /privacy-policy): a title, an intro and numbered sections with a list of them at the top.
 * Plain text in the `site.legal` catalog, so it reads well on phones and to crawlers.
 */
export function LegalPage({ title, intro, sections }: { title: string; intro: string; sections: { title: string; body: string }[] }) {
  const t = useTranslations("site.legal");
  const format = useFormatter();
  const id = (i: number) => `section-${i + 1}`;
  return (
    <Section className="max-w-3xl">
      <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
      <p className="mt-3 text-sm text-[var(--site-muted)]">{t("updated", { date: format.dateTime(new Date(`${LEGAL_VERSION}T00:00:00Z`), { dateStyle: "long", timeZone: "UTC" }) })}</p>
      <p className="mt-8 text-lg leading-8">{intro}</p>
      <nav aria-label={t("contents")} className="site-box mt-10 p-6">
        <h2 className="text-sm font-semibold">{t("contents")}</h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
          {sections.map((s, i) => (
            <li key={s.title}>
              <a href={`#${id(i)}`} className="underline-offset-4 hover:underline">
                {s.title}
              </a>
            </li>
          ))}
        </ol>
      </nav>
      {sections.map((s, i) => (
        <section key={s.title} id={id(i)} className="mt-12 scroll-mt-24">
          <h2 className="text-xl font-semibold">
            {i + 1}. {s.title}
          </h2>
          <p className="mt-3 leading-7 text-[var(--site-muted)]">{s.body}</p>
        </section>
      ))}
      <p className="mt-14 border-t border-[var(--site-line)] pt-6 text-sm">
        {t.rich("questions", {
          email: () => (
            <a href={contactHref(title)} className="underline underline-offset-4">
              {CONTACT_EMAIL}
            </a>
          ),
        })}
      </p>
    </Section>
  );
}
