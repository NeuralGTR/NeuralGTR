import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import Link from "next/link";

import { KEYS, RIVALS, siteContent } from "@/components/site/content";
import { EngineMark, FeatureRow, Heading, IconChip, MoreLink, PointGrid, type SiteIconName, Section, Tick, wrap } from "@/components/site/parts";
import { Screen } from "@/components/site/screen";
import { Actions, EndCta, Status } from "@/components/site/shell";
import { RivalMark } from "@/components/site/rival-mark";
import { ProviderLogo } from "@/components/ui/provider-logos";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/", (await getLocale()) as Locale);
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
  const standout: { icon: SiteIconName; title: string; body: string }[] = [
    { icon: "bolt", title: t("standout.quick.title"), body: t("standout.quick.body") },
    { icon: "lock", title: t("standout.encrypted.title"), body: t("standout.encrypted.body") },
    { icon: "browser", title: t("standout.anyBrowser.title"), body: t("standout.anyBrowser.body") },
    { icon: "computer", title: t("standout.desktop.title"), body: t("standout.desktop.body") },
    { icon: "shield", title: t("standout.sandbox.title"), body: t("standout.sandbox.body") },
    { icon: "team", title: t("standout.together.title"), body: t("standout.together.body") },
    { icon: "phone", title: t("standout.away.title"), body: t("standout.away.body") },
    { icon: "key", title: t("standout.anyModel.title"), body: t("standout.anyModel.body") },
  ];
  /** Beyond the chat window: work the app does on the computer and from other devices. */
  const beyond: { icon: SiteIconName; title: string; body: [string, string]; more: [string, string] }[] = [
    { icon: "computer", title: t("yourWholeDesktopNot"), body: [t("askAndTheModel"), t("itNeverTouchesPassword")], more: ["/products/desktop", t("more.screen")] },
    { icon: "phone", title: t("codeOnYourComputer"), body: [t("pairYourPhoneOr"), t("noAppToInstall")], more: ["/products/phone", t("more.phone")] },
    { icon: "globe", title: t("yourModelsOnYourPhone"), body: [t("localAnywhereChat"), t("localAnywhereEncrypted")], more: ["/products/local-anywhere", t("more.anywhere")] },
  ];
  const pill = "site-glass flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-sm shadow-none!";
  return (
    <>
      <section className="site-aura">
        <div className={`${wrap} flex flex-col items-center pt-16 text-center sm:pt-28`}>
          <h1 className="site-display max-w-4xl text-[2.9rem] text-balance sm:text-[5.25rem]">{t("oneInterfaceForEvery")}</h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-pretty sm:text-[1.3rem] sm:leading-9">
            {t.rich("runOpenModelsOn", { span: (chunks) => <span className="text-[var(--site-muted)]">{chunks}</span> })}
          </p>
          <div className="mt-10 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
            <Actions />
          </div>
        </div>
        <div className={`${wrap} mt-16 sm:mt-20`}>
          <Screen name="chat" priority />
        </div>
      </section>

      <section aria-label={t("worksWith")} className="mt-20 py-2">
        <p className="mb-6 text-center text-sm text-[var(--site-muted)]">{t("worksWithTheModels")}</p>
        <div className="site-marquee-mask overflow-hidden py-1">
          <div className="site-marquee gap-3">
            {[0, 1].map((copy) => (
              <div key={copy} className="flex shrink-0 gap-3 pr-3" aria-hidden={copy === 1}>
                {ENGINES.map((e) => (
                  <span key={e.name} className={pill}>
                    <EngineMark engine={e} /> {e.name}
                  </span>
                ))}
                {KEYS.map((k) => (
                  <span key={k.kind} className={pill}>
                    <ProviderLogo kind={k.kind} size={15} /> {k.name}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className={`${wrap} py-28 text-center sm:py-40`}>
        <p className="site-display mx-auto max-w-4xl text-[2.5rem] text-balance sm:text-7xl">
          {t("notAnotherChatbot")}
          <br />
          <span className="site-fade-text">{t("aWorkspaceForYour")}</span>
        </p>
      </section>

      <div className={`${wrap} space-y-28 sm:space-y-40`}>
        <FeatureRow title={t("modelsThatRunOn")} more={["/products/desktop", t("more.desktop")]} screen={<Screen name="models" />}>
          <p>{t("pickARecommendedModel")}</p>
          <p>{t("anyGgufFromHugging")}</p>
        </FeatureRow>
        <FeatureRow flip title={t("anAgentInYour")} more={["/products/code", t("more.code")]} screen={<Screen name="code" />}>
          <p>{t("itReadsEditsTests")}</p>
          <p>{t("runSeveralSessionsAt")}</p>
        </FeatureRow>
        <FeatureRow title={t("anyProviderWithYour")} more={["/how-it-works", t("more.howItWorks")]} screen={<Screen name="picker" />}>
          <p>{t("addAKeyFor")}</p>
          <p>{t("switchForAnyChat")}</p>
        </FeatureRow>
      </div>

      <Section className="mt-12">
        <ul className="grid gap-4 lg:grid-cols-3">
          {beyond.map((b) => (
            <li key={b.title} className="site-glass site-card flex flex-col p-7 sm:p-8">
              <IconChip name={b.icon} />
              <h3 className="site-display mt-7 text-[1.75rem] text-balance">{b.title}</h3>
              <p className="mt-4 text-[15px] leading-6 text-[var(--site-muted)]">{b.body[0]}</p>
              <p className="mt-3 flex-1 text-[15px] leading-6 text-[var(--site-muted)]">{b.body[1]}</p>
              <div className="mt-7">
                <MoreLink href={b.more[0]}>{b.more[1]}</MoreLink>
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <Heading title={t("whatAChatApp")} center>
          {t("localRunnersCodingAgents")}
        </Heading>
        <div className="mt-14">
          <PointGrid items={standout} columns={4} />
        </div>
        <div className="mt-10 text-center">
          <MoreLink href="/features">{t("more.features")}</MoreLink>
        </div>
      </Section>

      <Section className="pt-0 sm:pt-0">
        <Heading title={t("oneWorkspaceWhereverYou")} center>
          {t("theSameModelsChats")}
        </Heading>
        <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {PRODUCTS.map((p, i) => (
            <li key={p.id} className={`flex ${productSpan(i, PRODUCTS.length)}`}>
              <Link href={`/products/${p.id}`} className="site-glass site-card site-raise flex w-full flex-col p-6 sm:p-7">
                <IconChip name={p.icon} />
                <span className="site-display mt-6 text-2xl">{p.name}</span>
                <span className="mt-2 flex-1 text-[15px] leading-6 text-[var(--site-muted)]">{p.line}</span>
                <Status product={p} className="mt-4" />
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <section className={wrap}>
        <div className="site-aura">
          <div className="site-glass site-card grid gap-12 px-6 py-14 sm:px-12 sm:py-20 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <IconChip name="lock" />
              <div className="mt-8">
                <Heading title={t("privateByDefault")}>{t("yourChatsAreYours")}</Heading>
              </div>
              <div className="mt-8">
                <MoreLink href="/privacy">{t("howWeHandleYour")}</MoreLink>
              </div>
            </div>
            <ul className="grid content-center gap-x-10 gap-y-7 sm:grid-cols-2">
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
