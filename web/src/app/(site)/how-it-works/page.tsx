import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { KEYS, siteContent } from "@/components/site/content";
import { EngineMark, Heading, MoreLink, PageHero, Section } from "@/components/site/parts";
import { LocalModelScene, RoutesScene } from "@/components/site/scenes";
import { EndCta } from "@/components/site/shell";
import { ProviderLogo } from "@/components/ui/provider-logos";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/how-it-works", (await getLocale()) as Locale);
}

export default function HowItWorksPage() {
  const { ENGINES, FAQ, ROUTES } = siteContent(useLocale());
  const tr = useTranslations("site.howItWorks");
  const local = FAQ.find((f) => f.id === "whatDoI")!;
  const waysIn: [string, string][] = [
    [tr("desktopApp"), tr("desktopAppBody")],
    [tr("browserApp"), tr("browserAppBody")],
    [tr("terminalAndChrome"), tr("terminalAndChromeBody")],
  ];
  return (
    <>
      <PageHero icon="question" tint="sky" person="point" title={tr("oneAppYouChoose")}>
        {tr("neuralgtrIsTheApp2")}
      </PageHero>

      <Section>
        <ul className="grid gap-x-10 gap-y-10 md:grid-cols-3">
          {ROUTES.map((r) => (
            <li key={r.title} className="flex flex-col border-t border-[var(--site-line)] pt-6">
              <h2 className="text-xl font-semibold">{r.title}</h2>
              <p className="mt-1 text-sm text-[var(--site-muted)]">{r.where}</p>
              <p className="mt-4 flex-1 text-[15px] leading-6">{r.body}</p>
              <p className="mt-5 text-sm leading-6 text-[var(--site-muted)]">
                <span className="block font-medium text-[var(--site-text)]">{tr("whereYourMessagesGo")}</span>
                {r.data}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.2fr]">
          <Heading title={tr("thePickerShowsWhere")}>
            {tr("everyChatNamesIts")}
          </Heading>
          <RoutesScene />
        </div>
      </Section>

      <section className="site-sunk">
        <Section>
          <div className="grid items-center gap-12 lg:grid-cols-[1.2fr_1fr]">
            <LocalModelScene />
            <div>
              <Heading title={tr("aModelOnYour")}>
                {local.a}
              </Heading>
              <ul className="mt-8 flex flex-wrap gap-2">
                {ENGINES.map((e) => (
                  <li key={e.name} className="flex items-center gap-2 rounded-full bg-[var(--site-panel-2)] px-3.5 py-1.5 text-sm">
                    <EngineMark engine={e} /> {e.name}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Section>
      </section>

      <Section>
        <Heading title={tr("bringTheModelsYou")}>
          {tr("addAKeyOnce")}
        </Heading>
        <ul className="mt-10 flex flex-wrap gap-x-8 gap-y-4">
          {KEYS.map((k) => (
            <li key={k.kind} className="flex items-center gap-2.5 text-[15px]">
              <ProviderLogo kind={k.kind} size={22} />
              {k.name}
            </li>
          ))}
        </ul>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <Heading title={tr("whereYouUseIt")} />
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {waysIn.map(([t, b]) => (
            <div key={t} className="border-t border-[var(--site-line)] pt-5">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-2 text-sm leading-6 text-[var(--site-muted)]">{b}</p>
            </div>
          ))}
        </div>
        <div className="mt-10">
          <MoreLink href="/products">{tr("allProducts")}</MoreLink>
        </div>
      </Section>
      <EndCta />
    </>
  );
}
