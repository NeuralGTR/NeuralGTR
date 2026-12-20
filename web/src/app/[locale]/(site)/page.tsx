import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import { SiteLink as Link } from "@/components/site/site-link";
import type { ReactNode } from "react";

import { KEYS, RIVALS, siteContent } from "@/components/site/content";
import { EngineMark, Heading, MoreLink, PRODUCT_LOOK, SiteIcon, Section, Tick, wrap } from "@/components/site/parts";
import { Person } from "@/components/site/people";
import { AnywhereScene, CodeScene, HeroScene, LocalModelScene, PhoneScene, RoutesScene, ScreenScene } from "@/components/site/scenes";
import { Actions, EndCta, Status } from "@/components/site/shell";
import { RivalMark } from "@/components/site/rival-mark";
import { ProviderLogo } from "@/components/ui/provider-logos";
import { JsonLd } from "@/components/site/json-ld";
import { productsJsonLd, sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/", (await getLocale()) as Locale);
}

/** A feature told in two columns: the words on one side, the app doing it on the other (sides alternate). */
function Row({ title, children, more, scene, flip = false }: { title: string; children: ReactNode; more: [string, string]; scene: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
      <div className={flip ? "lg:order-2" : ""}>
        <h3 className="site-display text-[2rem] text-balance sm:text-5xl">{title}</h3>
        <div className="mt-5 space-y-4 text-lg leading-8 text-[var(--site-muted)] text-pretty">{children}</div>
        <div className="mt-8">
          <MoreLink href={more[0]}>{more[1]}</MoreLink>
        </div>
      </div>
      <div>{scene}</div>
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
 * The website's home page (docs/product/web.md#website): NeuralGTR as a workspace for every model rather than one more
 * chatbot, the app at work, what a chat app won't do, then links to the pages with the details. Every claim here is
 * one the app keeps today. The app itself is at /app; the desktop app's / goes there (lib/surface.ts).
 */
export default function HomePage() {
  const { ENGINES, PRODUCTS, PROMISES } = siteContent(useLocale());
  const t = useTranslations("site.home");
  /** What sets the app apart from a chat app: every line one the app keeps today. */
  const standout: { title: string; body: string }[] = [
    { title: t("standout.quick.title"), body: t("standout.quick.body") },
    { title: t("standout.encrypted.title"), body: t("standout.encrypted.body") },
    { title: t("standout.anyBrowser.title"), body: t("standout.anyBrowser.body") },
    { title: t("standout.desktop.title"), body: t("standout.desktop.body") },
    { title: t("standout.sandbox.title"), body: t("standout.sandbox.body") },
    { title: t("standout.together.title"), body: t("standout.together.body") },
    { title: t("standout.away.title"), body: t("standout.away.body") },
    { title: t("standout.anyModel.title"), body: t("standout.anyModel.body") },
  ];
  return (
    <>
      <JsonLd data={productsJsonLd(PRODUCTS)} />
      <section className={`${wrap} flex flex-col items-center pt-16 text-center sm:pt-24`}>
        <h1 className="site-display max-w-4xl text-[2.75rem] text-balance sm:text-7xl">{t("oneInterfaceForEvery")}</h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-pretty sm:text-[1.375rem] sm:leading-9">
          {t.rich("runOpenModelsOn", { span: (chunks) => <span className="text-[var(--site-muted)]">{chunks}</span> })}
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
        <p className="site-display mx-auto max-w-4xl text-[2.5rem] text-balance sm:text-7xl">
          {t("notAnotherChatbot")}
          <br />
          <span className="text-[var(--site-muted)]">{t("aWorkspaceForYour")}</span>
        </p>
      </section>

      <div className={`${wrap} space-y-28 sm:space-y-40`}>
        <Row
          title={t("modelsThatRunOn")}
          more={["/products/desktop", t("more.desktop")]}
          scene={<LocalModelScene />}
        >
          <p>{t("pickARecommendedModel")}</p>
          <p>{t("anyGgufFromHugging")}</p>
        </Row>
        <Row flip title={t("anAgentInYour")} more={["/products/code", t("more.code")]} scene={<CodeScene />}>
          <p>{t("itReadsEditsTests")}</p>
          <p>{t("runSeveralSessionsAt")}</p>
        </Row>
        <Row title={t("yourWholeDesktopNot")} more={["/products/desktop", t("more.screen")]} scene={<ScreenScene />}>
          <p>{t("askAndTheModel")}</p>
          <p>{t("itNeverTouchesPassword")}</p>
        </Row>
        <Row flip title={t("codeOnYourComputer")} more={["/products/phone", t("more.phone")]} scene={<PhoneScene />}>
          <p>{t("pairYourPhoneOr")}</p>
          <p>{t("noAppToInstall")}</p>
        </Row>
        <Row title={t("yourModelsOnYourPhone")} more={["/products/local-anywhere", t("more.anywhere")]} scene={<AnywhereScene />}>
          <p>{t("localAnywhereChat")}</p>
          <p>{t("localAnywhereEncrypted")}</p>
        </Row>
        <Row
          flip
          title={t("anyProviderWithYour")}
          more={["/how-it-works", t("more.howItWorks")]}
          scene={<RoutesScene />}
        >
          <p>{t("addAKeyFor")}</p>
          <p>{t("switchForAnyChat")}</p>
        </Row>
      </div>

      <Section className="mt-12">
        <Heading title={t("whatAChatApp")} center>
          {t("localRunnersCodingAgents")}
        </Heading>
        {/* A plain list in two columns, divided by hairlines: no tiles or icons. */}
        <ul className="mx-auto mt-14 grid max-w-5xl gap-x-12 sm:grid-cols-2">
          {standout.map((f) => (
            <li key={f.title} className="border-t border-[var(--site-line)] py-6">
              <p className="font-semibold">{f.title}</p>
              <p className="mt-1.5 text-[15px] leading-6 text-[var(--site-muted)]">{f.body}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8 text-center">
          <MoreLink href="/features">{t("more.features")}</MoreLink>
        </div>
      </Section>

      <Section>
        <Heading title={t("oneWorkspaceWhereverYou")} center>
          {t("theSameModelsChats")}
        </Heading>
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
                    <Status product={p} className="mt-4" />
                  </span>
                  {i < 2 && <Person name={look.person} className="mt-6 -mb-3 hidden h-56 w-auto shrink-0 self-end pr-4 sm:block" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </Section>

      <section className={wrap}>
        {/* The person stands in the left corner on the panel's bottom edge, as tall as the panel; the text and cards sit to his right. */}
        <div className="site-invert grid gap-12 overflow-hidden rounded-[var(--site-radius)] px-6 pt-14 sm:px-12 sm:pt-20 lg:grid-cols-[auto_1fr] lg:pl-6">
          <Person name="shades" className="-mb-1 hidden h-[30rem] w-auto self-end lg:block" />
          <div className="grid content-start gap-10 pb-14 sm:pb-20">
            <div>
              <Heading title={t("privateByDefault")}>{t("yourChatsAreYours")}</Heading>
              <div className="mt-8">
                <MoreLink href="/privacy">{t("howWeHandleYour")}</MoreLink>
              </div>
            </div>
            <ul className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
              {PROMISES.slice(0, 4).map((p) => (
                <Tick key={p.title}>
                  <b className="font-semibold">{p.title}</b>
                  <span className="mt-1 block text-[15px] leading-6 text-[var(--site-muted)]">{p.body}</span>
                </Tick>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <Section>
        <div className="grid items-center gap-10 lg:grid-cols-[1fr_1fr]">
          <div>
            <Heading title={t("localAndCloudModels")}>{t("howNeuralgtrStandsNext")}</Heading>
            <div className="mt-8">
              <MoreLink href="/compare">{t("seeTheComparison")}</MoreLink>
            </div>
          </div>
          {/* Wraps with the last row centred, so an odd count never leaves a hole on phones. */}
          <ul className="flex flex-wrap justify-center gap-3">
            {RIVALS.map((r) => (
              <li key={r.name} className="flex basis-[calc((100%-1.5rem)/3)] flex-col items-center gap-3 px-3 py-5 text-center">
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
