import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { Heading, MoreLink, PageHero, SiteIcon, Section } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/teams", (await getLocale()) as Locale);
}

export default function TeamsPage() {
  const { FAQ, TEAMS } = siteContent(useLocale());
  const tr = useTranslations("site.teams");
  const selfHost = FAQ.find((f) => f.id === "canMyCompany")!;
  return (
    <>
      <PageHero icon="team" eyebrow={tr("forTeams")} tint="sage" person="talk" title={tr("runItOnYour")}>
        {selfHost.a}
      </PageHero>
      <Section>
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {TEAMS.map(([t, b], i) => (
            <li key={t} className="site-box p-6 sm:p-7">
              <span className="flex size-9 items-center justify-center rounded-full bg-[var(--site-text)] text-sm text-[var(--site-bg)]">{String(i + 1).padStart(2, "0")}</span>
              <h2 className="site-display mt-5 text-lg font-semibold">{t}</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--site-muted)]">{b}</p>
            </li>
          ))}
        </ul>
        <div className="mt-10">
          <MoreLink href="/contact">{tr("talkToUs")}</MoreLink>
        </div>
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <div className="flex flex-col gap-8 md:flex-row md:items-center">
            <SiteIcon name="lock" size={6} />
            <Heading eyebrow={tr("nothingLeavesTheLaptop")} title={tr("localModelsKeepCompany")}>
              {tr("withTheDesktopApp")}
            </Heading>
          </div>
        </Section>
        </div>
      </section>
      <EndCta title={tr("tryItBeforeYou")} />
    </>
  );
}
