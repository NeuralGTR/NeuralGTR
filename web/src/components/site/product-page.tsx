import { useLocale, useTranslations } from "next-intl";
import { getLocale } from "next-intl/server";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { translator } from "@/lib/i18n/core";
import type { Locale } from "@/messages";

import { type ProductId, siteContent } from "./content";
import { Eyebrow, PageHero, PRODUCT_LOOK, SiteIcon, Section, Tick, wrap } from "./parts";
import { Actions, EndCta, Status } from "./shell";

/** The page for one product (app/(site)/products/<id>/page.tsx): what it is, a scene of it at work, what it does. */

export async function productMetadata(id: ProductId): Promise<Metadata> {
  const locale = (await getLocale()) as Locale;
  const t = translator("site", locale);
  const { product } = siteContent(locale);
  const p = product(id);
  return { title: t("productPage.metaTitle", { name: p.name }), description: p.lead };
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
      <PageHero icon={p.icon} eyebrow={p.name} title={p.title} tint={PRODUCT_LOOK[id].tint} person={PRODUCT_LOOK[id].person} actions={id === "web" ? <Actions /> : undefined}>
        {p.lead}
      </PageHero>
      <Section>
        <div className="grid items-start gap-12 lg:grid-cols-[1.25fr_1fr]">
          {scene}
          <div>
            <Status product={p} />
            <h2 className="site-display mt-5 text-3xl sm:text-4xl">{t("whatItDoes")}</h2>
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
          <Eyebrow>{t("alsoInNeuralgtr")}</Eyebrow>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {others.map((o) => (
              <li key={o.id} className="flex">
                <Link href={`/products/${o.id}`} data-tint={PRODUCT_LOOK[o.id].tint} className="site-box site-raise group flex w-full items-center gap-3 p-5">
                  <SiteIcon name={o.icon} size={2} />
                  <span className="min-w-0 flex-1 text-sm font-semibold">{o.name}</span>
                  <SiteIcon name="arrow" size={1.5} className="transition-transform duration-100 group-hover:translate-x-1" />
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
