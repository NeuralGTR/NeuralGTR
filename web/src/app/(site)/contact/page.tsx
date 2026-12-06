import { useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { PageHero, Section, SiteIcon, type SiteIconName } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import { SocialMark } from "@/components/site/social";
import { CONTACT_EMAIL, contactHref, SOCIAL_LINKS, SOURCE_URL } from "@/lib/site";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/contact", (await getLocale()) as Locale);
}

/**
 * How to reach NeuralGTR (docs/product/web.md#website): two plain choices, people and companies, each a `mailto:` link to
 * CONTACT_EMAIL with its own subject (no form, so nothing is stored on our side); then security reports and bugs on
 * GitHub (SECURITY.md), only while the repository is public; then the social accounts.
 */
export default function ContactPage() {
  const t = useTranslations("site.contact");
  const choices: { icon: SiteIconName; title: string; body: string; subject: string }[] = [
    { icon: "chat", title: t("people.title"), body: t("people.body"), subject: t("people.subject") },
    { icon: "team", title: t("companies.title"), body: t("companies.body"), subject: t("companies.subject") },
  ];
  const github = SOURCE_URL
    ? [
        { text: t("security"), link: t("securityLink"), href: `${SOURCE_URL}/security/advisories/new` },
        { text: t("bugs"), link: t("bugsLink"), href: `${SOURCE_URL}/issues/new/choose` },
        { text: t("questions"), link: t("questionsLink"), href: `${SOURCE_URL}/discussions` },
      ]
    : [];
  return (
    <>
      <PageHero icon="mail" eyebrow={t("eyebrow")} tint="peach" person="wave" title={t("title")}>
        {t("lead", { email: CONTACT_EMAIL })}
      </PageHero>
      <Section className="sm:py-20!">
        <ul className="grid gap-6 md:grid-cols-2">
          {choices.map((c) => (
            <li key={c.title} className="site-box flex flex-col p-7 sm:p-9">
              <span className="flex size-11 items-center justify-center rounded-full bg-[var(--site-text)] text-[var(--site-bg)]">
                <SiteIcon name={c.icon} size={2.25} />
              </span>
              <h2 className="site-display mt-6 text-2xl font-semibold">{c.title}</h2>
              <p className="mt-3 flex-1 leading-7 text-[var(--site-muted)]">{c.body}</p>
              <a href={contactHref(c.subject)} className="site-btn mt-8 w-fit">
                {t("emailUs")} <SiteIcon name="arrow" size={2} />
              </a>
            </li>
          ))}
        </ul>
        {github.length > 0 && (
          <ul className="mt-6 grid gap-x-6 gap-y-3 md:grid-cols-2 lg:grid-cols-3">
            {github.map((g) => (
              <li key={g.href} className="px-2 text-sm leading-6 text-[var(--site-muted)]">
                {g.text}{" "}
                <a href={g.href} target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--site-text)] underline underline-offset-4">
                  {g.link}
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-16 border-t border-[var(--site-line)] pt-10">
          <h2 className="text-lg font-semibold">{t("follow")}</h2>
          <ul className="mt-5 flex flex-wrap gap-3">
            {SOCIAL_LINKS.map((s) => (
              <li key={s.id}>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer me"
                  className="flex items-center gap-2.5 rounded-full bg-[var(--site-fill)] py-2 pr-4 pl-3 text-sm font-medium hover:bg-[var(--site-fill-2)]"
                >
                  <SocialMark id={s.id} size={16} />
                  {s.name}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </Section>
      <EndCta />
    </>
  );
}
