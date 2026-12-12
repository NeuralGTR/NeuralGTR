import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import Link from "next/link";

import { siteContent } from "@/components/site/content";
import { IconChip, PageHero, Section, Tick } from "@/components/site/parts";
import { EndCta, Status } from "@/components/site/shell";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/products", (await getLocale()) as Locale);
}

export default function ProductsPage() {
  const { PRODUCTS } = siteContent(useLocale());
  const t = useTranslations("site.products");
  return (
    <>
      <PageHero icon="team" title={t("oneWorkspaceWhereverYou")}>
        {t("theSameModelsChats")}
      </PageHero>
      <Section className="pt-12 sm:pt-16">
        <ul className="grid gap-4 lg:grid-cols-2">
          {PRODUCTS.map((p) => (
            <li key={p.id} className="flex">
              <Link href={`/products/${p.id}`} className="site-glass site-card site-raise flex w-full flex-col p-6 sm:p-8">
                <IconChip name={p.icon} />
                <span className="site-display mt-6 text-3xl">{p.name}</span>
                <Status product={p} className="mt-2" />
                <span className="mt-3 text-[15px] leading-6 text-[var(--site-muted)]">{p.lead}</span>
                <ul className="mt-6 flex-1 space-y-2.5">
                  {p.points.slice(0, 3).map((pt) => (
                    <Tick key={pt}>{pt}</Tick>
                  ))}
                </ul>
                <span className="mt-8 text-sm font-medium">{t("moreAbout", { name: p.name })}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
      <EndCta />
    </>
  );
}
