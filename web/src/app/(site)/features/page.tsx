import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { PageHero, SiteIcon, Section } from "@/components/site/parts";
import { ChartScene, DocsScene, MemoryScene, PythonScene, SearchScene, VoiceScene } from "@/components/site/scenes";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/features", (await getLocale()) as Locale);
}

const SCENES = [SearchScene, DocsScene, ChartScene, VoiceScene, MemoryScene, PythonScene];

export default function FeaturesPage() {
  const { FEATURES, MORE } = siteContent(useLocale());
  const tr = useTranslations("site.features");
  return (
    <>
      <PageHero icon="bolt" tint="peach" person="walk" eyebrow={tr("features")} title={tr("everythingYouDExpect")}>
        {tr("everyFeatureWorksWith")}
      </PageHero>
      <Section>
        <ul className="grid gap-x-8 gap-y-14 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => {
            const Scene = SCENES[i];
            return (
              <li key={f.title}>
                <Scene />
                <h2 className="mt-7 flex items-center gap-2.5 text-lg font-semibold">
                  <SiteIcon name={f.icon} size={2} /> {f.title}
                </h2>
                <p className="mt-1.5 text-sm leading-6 text-[var(--site-muted)]">{f.body}</p>
              </li>
            );
          })}
        </ul>
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <h2 className="site-display text-3xl font-semibold sm:text-4xl">{tr("andMore")}</h2>
          <ul className="mt-10 grid gap-px bg-[var(--site-line)] sm:grid-cols-2 lg:grid-cols-4">
            {MORE.map(([t, b]) => (
              <li key={t} className="bg-[var(--site-bg)] p-5">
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
