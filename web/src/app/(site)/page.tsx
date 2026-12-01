import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";

import { KEYS, RIVALS, siteContent } from "@/components/site/content";
import { EngineMark, Eyebrow, Heading, MoreLink, PRODUCT_LOOK, SiteIcon, Section, Tick, wrap } from "@/components/site/parts";
import { Person } from "@/components/site/people";
import { Reveal } from "@/components/site/reveal";
import { CodeScene, HeroScene, LocalModelScene, RoutesScene, SearchScene } from "@/components/site/scenes";
import { Actions, EndCta, Status } from "@/components/site/shell";
import { RivalMark } from "@/components/site/rival-mark";
import { ProviderLogo } from "@/components/ui/provider-logos";
import { SOURCE_URL } from "@/lib/site";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/", (await getLocale()) as Locale);
}

/** A feature told in two columns: the words on one side, the app doing it on the other (sides alternate). */
function Row({ eyebrow, title, children, more, scene, flip = false }: { eyebrow: string; title: string; children: ReactNode; more: [string, string]; scene: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
      <Reveal className={flip ? "lg:order-2" : ""}>
        <Eyebrow>{eyebrow}</Eyebrow>
        <h3 className="site-display mt-4 text-[2rem] text-balance sm:text-5xl">{title}</h3>
        <div className="mt-5 space-y-4 text-lg leading-8 text-[var(--site-muted)] text-pretty">{children}</div>
        <div className="mt-8">
          <MoreLink href={more[0]}>{more[1]}</MoreLink>
        </div>
      </Reveal>
      <Reveal delay={0.1}>{scene}</Reveal>
    </div>
  );
}

/**
 * Grid spans for the products' cards, so every row fills whatever the count: on wide screens (6 columns) the first two
 * are halves, the rest thirds, and a leftover row of one or two becomes halves (or one whole row); on two columns an
 * odd last card takes the whole row.
 */
function productSpan(i: number, count: number): string {
  const odd = count % 2 === 1 && i === count - 1 ? "sm:col-span-2" : "";
  if (i < 2) return `lg:col-span-3 ${odd}`;
  const rest = count - 2;
  const tail = rest === 1 ? 1 : [0, 4, 2][rest % 3];
  if (i - 2 < rest - tail) return `lg:col-span-2 ${odd}`;
  return `${tail === 1 ? "lg:col-span-6" : "lg:col-span-3"} ${odd}`;
}

/**
 * The website's home page (docs/product/web.md#website): what NeuralGTR is, the app at work, then a short tour that
 * links to the pages with the details. The app itself is at /app; the desktop app's / goes there (lib/surface.ts).
 */
export default function HomePage() {
  const { ENGINES, FEATURES, PRODUCTS, PROMISES } = siteContent(useLocale());
  const t = useTranslations("site.home");
  return (
    <>
      <section className={`${wrap} flex flex-col items-center pt-16 text-center sm:pt-24`}>
        {/* Only once the repository is public: until then nothing may call the code open source (lib/site.ts). */}
        {SOURCE_URL && (
          <a href={SOURCE_URL} className="mb-7 inline-flex items-center gap-2 rounded-full bg-[var(--site-fill)] px-4 py-1.5 text-sm hover:bg-[var(--site-fill-2)]">
            {t("openSourceAgpl3")}
            <SiteIcon name="arrow" size={1.5} />
          </a>
        )}
        <h1 className="site-display max-w-4xl text-[2.75rem] text-balance sm:text-7xl">{t("runAiOnYour")}</h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-pretty sm:text-[1.375rem] sm:leading-9">
          {t.rich("chatAndCodeWith", { span: (chunks) => <span className="text-[var(--site-muted)]">{chunks}</span> })}
        </p>
        <div className="mt-10 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <Actions />
        </div>
      </section>

      <section className={`${wrap} mt-16 sm:mt-20`}>
        <div data-tint="sand" className="site-box relative overflow-hidden px-3 pt-8 sm:px-10 sm:pt-14 lg:px-40">
          <Person name="wave" delay={0} className="site-sway absolute bottom-0 left-6 hidden h-80 w-auto lg:block" />
          <Person name="sit" delay={-1.6} className="site-sway absolute right-4 bottom-0 hidden h-64 w-auto lg:block" />
          <div className="relative -mb-px translate-y-px">
            <HeroScene />
          </div>
        </div>
      </section>

      <section aria-label={t("worksWith")} className="mt-16 overflow-hidden py-2">
        <p className="mb-5 text-center text-sm text-[var(--site-muted)]">{t("worksWithTheModels")}</p>
        <div className="site-marquee gap-3">
          {[0, 1].map((copy) => (
            <div key={copy} className="flex shrink-0 gap-3 pr-3" aria-hidden={copy === 1}>
              {ENGINES.map((e) => (
                <span key={e.name} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-[var(--site-panel)] px-4 py-2 text-sm">
                  <EngineMark engine={e} /> {e.name}
                </span>
              ))}
              {KEYS.map((k) => (
                <span key={k.kind} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-[var(--site-panel)] px-4 py-2 text-sm">
                  <ProviderLogo kind={k.kind} size={15} /> {k.name}
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className={`${wrap} py-28 text-center sm:py-40`}>
        <Reveal>
          <p className="site-display mx-auto max-w-4xl text-[2.5rem] text-balance sm:text-7xl">
            {t("yourModelsYourKeys")}
            <br />
            <span className="text-[var(--site-muted)]">{t("yourComputer")}</span>
          </p>
        </Reveal>
      </section>

      <div className={`${wrap} space-y-28 sm:space-y-40`}>
        <Row
          eyebrow={t("localModels")}
          title={t("modelsThatRunOn")}
          more={["/products/desktop", t("more.desktop")]}
          scene={<LocalModelScene />}
        >
          <p>{t("pickARecommendedModel")}</p>
          <p>{t("anyGgufFromHugging")}</p>
        </Row>
        <Row
          flip
          eyebrow={t("everyModel")}
          title={t("anyProviderWithYour")}
          more={["/how-it-works", t("more.howItWorks")]}
          scene={<RoutesScene />}
        >
          <p>{t("addAKeyFor")}</p>
          <p>{t("switchForAnyChat")}</p>
        </Row>
        <Row eyebrow={t("code")} title={t("anAgentThatWorks")} more={["/products/code", t("more.code")]} scene={<CodeScene />}>
          <p>{t("itReadsEditsAnd")}</p>
          <p>{t("inTheDesktopApp")}</p>
        </Row>
        <Row flip eyebrow={t("builtIn")} title={t("searchDocumentsAndVoice")} more={["/features", t("more.features")]} scene={<SearchScene />}>
          <p>{t("answersFromTheWeb")}</p>
        </Row>
      </div>

      <Section className="mt-12">
        <Reveal>
          <Heading eyebrow={t("products")} title={t("oneWorkspaceWhereverYou")} center>
            {t("theSameModelsChats")}
          </Heading>
        </Reveal>
        <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {PRODUCTS.map((p, i) => {
            const look = PRODUCT_LOOK[p.id];
            return (
              <li key={p.id} className={`flex ${productSpan(i, PRODUCTS.length)}`}>
                <Link href={`/products/${p.id}`} data-tint={look.tint} className="site-box site-raise group flex w-full overflow-hidden">
                  <span className="flex min-w-0 flex-1 flex-col p-6 sm:p-7">
                    <SiteIcon name={p.icon} size={3} />
                    <span className="site-display mt-6 text-2xl">{p.name}</span>
                    <span className="mt-2 flex-1 text-[15px] leading-6 text-[var(--site-muted)]">{p.line}</span>
                    <span className="mt-6">
                      <Status product={p} />
                    </span>
                  </span>
                  {i < 2 && <Person name={look.person} className="mt-6 -mb-3 hidden h-56 w-auto shrink-0 self-end pr-4 sm:block" />}
                </Link>
              </li>
            );
          })}
          <li className="flex sm:col-span-2 lg:col-span-6">
            <Link href="/features" className="site-box site-raise group flex w-full flex-col gap-6 p-6 sm:p-7 lg:flex-row lg:items-center">
              <span className="site-display shrink-0 text-2xl">{t("inEveryProduct")}</span>
              <span className="flex flex-1 flex-wrap gap-2">
                {FEATURES.map((f) => (
                  <span key={f.title} className="inline-flex items-center gap-2 rounded-full bg-[var(--site-bg)] px-3.5 py-2 text-sm">
                    <SiteIcon name={f.icon} size={2} /> {f.title}
                  </span>
                ))}
              </span>
              <SiteIcon name="arrow" size={3} className="transition-transform duration-200 group-hover:translate-x-1" />
            </Link>
          </li>
        </ul>
      </Section>

      <section className={wrap}>
        {/* The person stands in the left corner on the panel's bottom edge, as tall as the panel; the text and cards sit to his right. */}
        <div className="site-invert grid gap-12 overflow-hidden rounded-[var(--site-radius)] px-6 pt-14 sm:px-12 sm:pt-20 lg:grid-cols-[auto_1fr] lg:pl-6">
          <Person name="shades" className="-mb-1 hidden h-[30rem] w-auto self-end lg:block" />
          <div className="grid content-start gap-10 pb-14 sm:pb-20">
            <Reveal>
              <Heading eyebrow={t("privacy")} title={t("privateByDefault")}>
                {t("yourChatsAreYours")}
              </Heading>
              <div className="mt-8">
                <MoreLink href="/privacy">{t("howWeHandleYour")}</MoreLink>
              </div>
            </Reveal>
            <ul className="grid gap-3 sm:grid-cols-2">
              {PROMISES.slice(0, 4).map((p, i) => (
                <li key={p.title}>
                  <Reveal delay={i * 0.08} className="site-box h-full p-6">
                    <ul>
                      <Tick>
                        <b className="font-semibold">{p.title}</b>
                      </Tick>
                    </ul>
                    <p className="mt-2 pl-8 text-[15px] leading-6 text-[var(--site-muted)]">{p.body}</p>
                  </Reveal>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <Section>
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1fr]">
          <Reveal>
            <Heading eyebrow={t("compare")} title={t("localAndCloudModels")}>
              {t("howNeuralgtrStandsNext")}
            </Heading>
            <div className="mt-8">
              <MoreLink href="/compare">{t("seeTheComparison")}</MoreLink>
            </div>
          </Reveal>
          {/* Wraps with the last row centred, so an odd count never leaves a hole on phones. */}
          <ul className="flex flex-wrap justify-center gap-3">
            {RIVALS.map((r) => (
              <li key={r.name} className="site-box flex basis-[calc((100%-1.5rem)/3)] flex-col items-center gap-3 px-3 py-5 text-center">
                <RivalMark rival={r} />
                <span className="text-sm text-[var(--site-muted)]">{t("vs", { name: r.name })}</span>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <EndCta />
    </>
  );
}
