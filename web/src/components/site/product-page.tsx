import { useLocale, useTranslations } from "next-intl";
import { getLocale } from "next-intl/server";
import type { Metadata } from "next";
import { SiteLink as Link } from "@/components/site/site-link";
import type { ReactNode } from "react";

import type { Locale } from "@/messages";

import { type ProductId, siteContent } from "./content";
import { JsonLd } from "./json-ld";
import { PageHero, PRODUCT_LOOK, SiteIcon, Section, Tick, wrap } from "./parts";
import { productJsonLd, productPageMetadata } from "./seo";
import { Actions, EndCta, Status } from "./shell";

/** The page for one product (app/[locale]/(site)/products/<id>/page.tsx): what it is, a scene of it at work, what it does. */

export async function productMetadata(id: ProductId): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  return productPageMetadata(siteContent(locale).product(id), locale);
}

/** A real screenshot in the app's matching theme (globals.css shows .brand-light or .brand-dark). */
export function Shot({ light, dark, alt, width, height }: { light: string; dark?: string; alt: string; width: number; height: number }) {
  return (
    <div className="site-box site-scene site-strong overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed screenshots */}
      <img src={light} alt={alt} width={width} height={height} className={`${dark ? "brand-light" : ""} h-auto w-full`} />
      {dark && (
        // eslint-disable-next-line @next/next/no-img-element -- fixed screenshots
        <img src={dark} alt={alt} width={width} height={height} className="brand-dark h-auto w-full" />
      )}
    </div>
  );
}

export function ProductPage({ id, scene, children }: { id: ProductId; scene: ReactNode; children?: ReactNode }) {
  const { PRODUCTS, product } = siteContent(useLocale());
  const t = useTranslations("site.productPage");
  const p = product(id);
  const others = PRODUCTS.filter((o) => o.id !== id);
  return (
    <>
      <JsonLd data={productJsonLd(p)} />
      <PageHero icon={p.icon} title={p.title} tint={PRODUCT_LOOK[id].tint} person={PRODUCT_LOOK[id].person} actions={id === "web" ? <Actions /> : undefined}>
        {p.lead}
      </PageHero>
      <Section>
        <div className="grid items-start gap-12 lg:grid-cols-[1.25fr_1fr]">
          {scene}
          <div>
            <Status product={p} className="mb-4" />
            <h2 className="site-display text-3xl sm:text-4xl">{t("whatItDoes")}</h2>
            <ul className="mt-6 space-y-3.5">
              {p.points.map((pt) => (
                <Tick key={pt}>{pt}</Tick>
              ))}
            </ul>
          </div>
        </div>
      </Section>
      {children}
      <section>
        <div className={`${wrap} pt-8`}>
          <h2 className="text-lg font-semibold">{t("alsoInNeuralgtr")}</h2>
          <ul className="mt-4 flex flex-wrap gap-x-8 gap-y-3">
            {others.map((o) => (
              <li key={o.id}>
                <Link href={`/products/${o.id}`} className="flex items-center gap-2 text-[15px] text-[var(--site-muted)] hover:text-[var(--site-text)]">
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
