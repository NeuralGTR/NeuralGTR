import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { Heading, PageHero, SiteIcon, Section, Tick } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/privacy", (await getLocale()) as Locale);
}

export default function PrivacyPage() {
  const { PROMISES, ROUTES } = siteContent(useLocale());
  const t = useTranslations("site.privacy");
  return (
    <>
      <PageHero icon="lock" eyebrow={t("privacy")} tint="sage" person="shades" title={t("privateByDefault")}>
        {t("yourChatsAreYours")}{" "}
        <Link href="/privacy-policy" className="underline underline-offset-4">
          {t("readThePolicy")}
        </Link>
      </PageHero>
      <Section>
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {PROMISES.map((p) => (
            <li key={p.title} className="site-box p-6">
              <ul>
                <Tick>
                  <b className="text-base">{p.title}</b>
                </Tick>
              </ul>
              <p className="mt-3 pl-7 text-sm leading-6 text-[var(--site-muted)]">{p.body}</p>
            </li>
          ))}
        </ul>
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <Heading eyebrow={t("whereYourMessagesGo")} title={t("itDependsOnThe")} />
          <ul className="mt-10 grid gap-6 md:grid-cols-3">
            {ROUTES.map((r) => (
              <li key={r.title} className="site-box p-6">
                <p className="flex items-center gap-3 font-semibold">
                  <SiteIcon name={r.icon} size={2} /> {r.title}
                </p>
                <p className="mt-4 text-sm leading-6">{r.data}</p>
              </li>
            ))}
          </ul>
        </Section>
        </div>
      </section>
      <EndCta title={t("seeForYourself")} />
    </>
  );
}
