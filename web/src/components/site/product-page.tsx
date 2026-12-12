import { useLocale, useTranslations } from "next-intl";
import { getLocale } from "next-intl/server";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import type { Locale } from "@/messages";

import { type ProductId, siteContent } from "./content";
import { JsonLd } from "./json-ld";
import { PageHero, SiteIcon, Section, Tick, wrap } from "./parts";
import { Screen, type ScreenName } from "./screen";
import { productJsonLd, productPageMetadata } from "./seo";
import { Actions, EndCta, Status } from "./shell";

/** The page for one product (app/(site)/products/<id>/page.tsx): what it is, a screenshot of it at work, what it does. */

export async function productMetadata(id: ProductId): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  return productPageMetadata(siteContent(locale).product(id));
}

export function ProductPage({ id, screen, children }: { id: ProductId; screen?: ScreenName; children?: ReactNode }) {
  const { PRODUCTS, product } = siteContent(useLocale());
  const t = useTranslations("site.productPage");
  const p = product(id);
  const others = PRODUCTS.filter((o) => o.id !== id);
  return (
    <>
      <JsonLd data={productJsonLd(p)} />
      <PageHero icon={p.icon} title={p.title} actions={id === "web" ? <Actions /> : undefined}>
        {p.lead}
      </PageHero>
      {screen && (
        <section className={`${wrap} mt-10 sm:mt-14`}>
          <Screen name={screen} priority />
        </section>
      )}
      <Section>
        <div className="site-glass site-card grid gap-10 p-7 sm:p-12 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <Status product={p} className="mb-4" />
            <h2 className="site-display text-3xl sm:text-4xl">{t("whatItDoes")}</h2>
          </div>
          <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {p.points.map((pt) => (
              <Tick key={pt}>{pt}</Tick>
            ))}
          </ul>
        </div>
      </Section>
      {children}
      <section>
        <div className={`${wrap} pt-8`}>
          <h2 className="text-lg font-semibold">{t("alsoInNeuralgtr")}</h2>
          <ul className="mt-5 flex flex-wrap gap-2.5">
            {others.map((o) => (
              <li key={o.id}>
                <Link href={`/products/${o.id}`} className="site-glass flex items-center gap-2 rounded-full px-4 py-2 text-[14px] shadow-none! hover:border-[var(--site-line-strong)]">
                  <SiteIcon name={o.icon} size={2} />
                  {o.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <EndCta />
    </>
  );
}
