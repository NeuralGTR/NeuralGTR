import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import Link from "next/link";

import { siteContent } from "@/components/site/content";
import { PageHero, PRODUCT_LOOK, SiteIcon, Section, Tick } from "@/components/site/parts";
import { Person } from "@/components/site/people";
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
      <PageHero icon="team" eyebrow={t("products")} tint="lilac" person="arms" title={t("oneWorkspaceWhereverYou")}>
        {t("theSameModelsChats")}
      </PageHero>
      <Section>
        <ul className="grid gap-4 lg:grid-cols-2">
          {PRODUCTS.map((p) => (
            <li key={p.id} className="flex">
              <Link href={`/products/${p.id}`} data-tint={PRODUCT_LOOK[p.id].tint} className="site-box site-raise group relative flex w-full flex-col overflow-hidden p-6 sm:p-8">
                <span className="flex items-start justify-between gap-4">
                  <span className="flex size-14 items-center justify-center rounded-full bg-[var(--site-bg)]">
                    <SiteIcon name={p.icon} size={3} />
                  </span>
                  <Status product={p} />
                </span>
                <span className="site-display mt-6 text-3xl">{p.name}</span>
                <span className="mt-3 text-[15px] leading-6 text-[var(--site-muted)]">{p.lead}</span>
                <ul className="mt-6 flex-1 space-y-2.5">
                  {p.points.slice(0, 3).map((pt) => (
                    <Tick key={pt}>{pt}</Tick>
                  ))}
                </ul>
                <span className="mt-8 flex items-end justify-between gap-4">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {t("moreAbout", { name: p.name })} <SiteIcon name="arrow" size={2} className="transition-transform duration-200 group-hover:translate-x-1" />
                  </span>
                  <Person name={PRODUCT_LOOK[p.id].person} className="-mb-8 hidden h-36 w-auto shrink-0 sm:block" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>
      <EndCta />
    </>
  );
}
