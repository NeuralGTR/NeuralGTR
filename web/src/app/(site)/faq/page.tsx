import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { siteContent } from "@/components/site/content";
import { PageHero, SiteIcon, Section } from "@/components/site/parts";
import { EndCta } from "@/components/site/shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site.faq");
  return { title: t("metaTitle") };
}

export default function FaqPage() {
  const { FAQ } = siteContent(useLocale());
  const t = useTranslations("site.faq");
  return (
    <>
      <PageHero icon="question" tint="lilac" person="think" eyebrow={t("faq")} title={t("questionsAnswered")} />
      <Section>
        <div className="mx-auto max-w-3xl space-y-4">
          {FAQ.map((f, i) => (
            <details key={f.q} open={i === 0} className="site-box group">
              <summary className="flex cursor-pointer list-none items-center gap-4 p-5 font-semibold [&::-webkit-details-marker]:hidden">
                <span className="flex-1">{f.q}</span>
                <span className="transition-transform duration-100 group-open:rotate-90">
                  <SiteIcon name="arrow" size={2} />
                </span>
              </summary>
              <p className="px-5 pb-5 text-sm leading-7 text-[var(--site-muted)]">{f.a}</p>
            </details>
          ))}
        </div>
      </Section>
      <EndCta />
    </>
  );
}
