import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { FeatureRow, PageHero, PointGrid, Section } from "@/components/site/parts";
import { Screen, type ScreenName } from "@/components/site/screen";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/features", (await getLocale()) as Locale);
}

/** The features shown in a screenshot of the app, by their place in FEATURES; the rest are cards. */
const SHOWN: Partial<Record<number, ScreenName>> = { 1: "documents", 2: "chat", 4: "memory" };

export default function FeaturesPage() {
  const { FEATURES, MORE } = siteContent(useLocale());
  const tr = useTranslations("site.features");
  const shown = FEATURES.flatMap((f, i) => (SHOWN[i] ? [{ ...f, screen: SHOWN[i] }] : []));
  const rest = FEATURES.filter((_, i) => !SHOWN[i]);
  return (
    <>
      <PageHero icon="bolt" title={tr("everythingYouDExpect")}>
        {tr("everyFeatureWorksWith")}
      </PageHero>
      <Section className="pt-12 sm:pt-16">
        <div className="space-y-28 sm:space-y-36">
          {shown.map((f, i) => (
            <FeatureRow key={f.title} flip={i % 2 === 1} title={f.title} screen={<Screen name={f.screen} />}>
              <p>{f.body}</p>
            </FeatureRow>
          ))}
        </div>
      </Section>
      <Section className="pt-0 sm:pt-0">
        <PointGrid items={rest} />
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-glass site-card mx-auto max-w-6xl">
          <Section>
            <h2 className="site-display text-3xl sm:text-4xl">{tr("andMore")}</h2>
            <ul className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
              {MORE.map(([t, b]) => (
                <li key={t} className="border-t border-[var(--site-line)] pt-5">
                  <h3 className="font-semibold">{t}</h3>
                  <p className="mt-1.5 text-sm leading-6 text-[var(--site-muted)]">{b}</p>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </section>
      <EndCta />
    </>
  );
}
