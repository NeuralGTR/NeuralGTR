import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { KEYS, siteContent } from "@/components/site/content";
import { EngineMark, Heading, MoreLink, PageHero, SiteIcon, Section } from "@/components/site/parts";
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
      <PageHero icon="question" eyebrow={tr("howItWorks")} tint="sky" person="point" title={tr("oneAppYouChoose")}>
        {tr("neuralgtrIsTheApp2")}
      </PageHero>

      <Section>
        <ol className="grid gap-8 md:grid-cols-3">
          {ROUTES.map((r, i) => (
            <li key={r.title} className="site-box flex flex-col p-6 sm:p-7">
              <span className="flex items-center justify-between">
                <span className="flex size-10 items-center justify-center rounded-full bg-[var(--site-text)] text-lg text-[var(--site-bg)]">{i + 1}</span>
                <SiteIcon name={r.icon} size={3} />
              </span>
              <h2 className="site-display mt-6 text-xl font-semibold">{r.title}</h2>
              <p className="mt-1 text-xs text-[var(--site-muted)]">{r.where}</p>
              <p className="mt-4 flex-1 text-sm leading-6">{r.body}</p>
              <p className="mt-6 rounded-2xl bg-[var(--site-bg)] p-4 text-sm leading-6">
                <span className="block text-xs text-[var(--site-muted)]">{tr("whereYourMessagesGo")}</span>
                {r.data}
              </p>
            </li>
          ))}
        </ol>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.2fr]">
          <Heading eyebrow={tr("alwaysVisible")} title={tr("thePickerShowsWhere")}>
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
              <Heading eyebrow={tr("localModels")} title={tr("aModelOnYour")}>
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
        <Heading eyebrow={tr("yourOwnKeys")} title={tr("bringTheModelsYou")}>
          {tr("addAKeyOnce")}
        </Heading>
        <ul className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {KEYS.map((k) => (
            <li key={k.kind} className="site-box flex flex-col items-center gap-3 p-5">
              <ProviderLogo kind={k.kind} size={28} />
              <span className="text-[13px]">{k.name}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <Heading eyebrow={tr("waysIn")} title={tr("whereYouUseIt")} />
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {waysIn.map(([t, b]) => (
            <div key={t} className="border-l-2 border-[var(--site-text)] pl-5">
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
