import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { EngineMark, Heading, MoreLink, PageHero, SiteIcon, Section } from "@/components/site/parts";
import { AnywhereScene, HeroScene, LocalModelScene } from "@/components/site/scenes";
import { EndCta, Status } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/local-models", (await getLocale()) as Locale);
}

/** /local-models: running open models on your own computer with the desktop app (docs/product/desktop.md#local-models). */
export default function LocalModelsPage() {
  const { ENGINES, product } = siteContent(useLocale());
  const t = useTranslations("site.localModelsPage");
  const offline = useTranslations("site.productsDesktop");
  const steps: [string, string][] = [
    [t("pickTitle"), t("pickBody")],
    [t("downloadTitle"), t("downloadBody")],
    [t("runTitle"), t("runBody")],
  ];
  return (
    <>
      <PageHero icon="computer" tint="sand" person="chair" title={t("title")}>
        {t("lead")}
      </PageHero>

      <Section>
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <Heading title={t("stepsTitle")} />
            <ol className="mt-10">
              {steps.map(([title, body]) => (
                <li key={title} className="border-t border-[var(--site-line)] py-5">
                  <h2 className="text-lg font-semibold">{title}</h2>
                  <p className="mt-1 text-[15px] leading-6 text-[var(--site-muted)]">{body}</p>
                </li>
              ))}
            </ol>
          </div>
          <LocalModelScene />
        </div>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <div className="grid gap-12 md:grid-cols-2">
          <div>
            <h2 className="site-display text-3xl text-balance sm:text-4xl">{t("fitTitle")}</h2>
            <p className="mt-4 text-[15px] leading-7 text-[var(--site-muted)]">{t("fitBody")}</p>
          </div>
          <div>
            <h2 className="site-display text-3xl text-balance sm:text-4xl">{t("serversTitle")}</h2>
            <p className="mt-4 text-[15px] leading-7 text-[var(--site-muted)]">{t("serversBody")}</p>
            <ul className="mt-6 flex flex-wrap gap-2">
              {ENGINES.map((e) => (
                <li key={e.name} className="flex items-center gap-2 rounded-full bg-[var(--site-fill)] px-3 py-1.5 text-sm">
                  <EngineMark engine={e} /> {e.name}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
          <Section>
            <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.2fr]">
              <div>
                <SiteIcon name="lock" size={5} />
                <div className="mt-6">
                  <Heading title={t("privateTitle")}>
                    {offline("withALocalModel")}
                  </Heading>
                </div>
              </div>
              <HeroScene />
            </div>
          </Section>
        </div>
      </section>

      <Section className="pb-0 sm:pb-0">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <Heading title={t("anywhereTitle")}>{t("anywhereBody")}</Heading>
            <Status product={product("local-anywhere")} className="mt-6" />
            <div className="mt-6">
              <MoreLink href="/products/local-anywhere">{t("moreAnywhere")}</MoreLink>
            </div>
          </div>
          <AnywhereScene />
        </div>
      </Section>

      <Section>
        <div className="flex flex-col gap-6">
          <Status product={product("desktop")} />
          <p className="max-w-2xl text-[15px] leading-7 text-[var(--site-muted)]">{t("platforms")}</p>
          <div className="flex flex-wrap gap-3">
            <MoreLink href="/products/desktop">{t("moreDesktop")}</MoreLink>
            <MoreLink href="/how-it-works">{t("moreHowItWorks")}</MoreLink>
          </div>
        </div>
      </Section>

      <EndCta title={t("endTitle")}>{t("endBody")}</EndCta>
    </>
  );
}
