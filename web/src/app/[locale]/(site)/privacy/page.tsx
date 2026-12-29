import { useLocale, useTranslations } from "next-intl";
import { SiteLink as Link } from "@/components/site/site-link";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { Heading, PageHero, Section, Tick } from "@/components/site/parts";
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
      <PageHero icon="lock" tint="sage" person="shades" title={t("privateByDefault")}>
        {t("yourChatsAreYours")}{" "}
        <Link href="/privacy-policy" className="underline underline-offset-4">
          {t("readThePolicy")}
        </Link>
      </PageHero>
      <Section>
        <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
          {PROMISES.map((p) => (
            <Tick key={p.title}>
              <b className="text-base">{p.title}</b>
              <span className="mt-1.5 block text-sm leading-6 text-[var(--site-muted)]">{p.body}</span>
            </Tick>
          ))}
        </ul>
      </Section>
      <section className="px-4 sm:px-6">
        <div className="site-invert mx-auto max-w-6xl rounded-[var(--site-radius)]">
        <Section>
          <Heading title={t("itDependsOnThe")} />
          <ul className="mt-10 grid gap-6 md:grid-cols-3">
            {ROUTES.map((r) => (
              <li key={r.title} className="border-t border-[var(--site-line)] pt-5">
                <p className="font-semibold">{r.title}</p>
                <p className="mt-2 text-sm leading-6 text-[var(--site-muted)]">{r.data}</p>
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
