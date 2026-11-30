import { useLocale, useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";
import Link from "next/link";

import { siteContent } from "@/components/site/content";
import { Eyebrow, PageHero, PRODUCT_LOOK, SiteIcon, Section, Tick } from "@/components/site/parts";
import { Actions, EndCta, Status } from "@/components/site/shell";
import { DOWNLOAD_URL } from "@/lib/site";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/download", (await getLocale()) as Locale);
}

/**
 * /download: the desktop app for each system (docs/product/desktop.md#builds). Until DOWNLOAD_URL is set (lib/site.ts)
 * it says plainly that the app isn't out yet and points to the browser app.
 */
export default function DownloadPage() {
  const { PRODUCTS, product } = siteContent(useLocale());
  const t = useTranslations("site.download");
  const desktop = product("desktop");
  const platforms: [string, string][] = [
    [t("macos"), t("macosDetail")],
    [t("windows"), t("windowsDetail")],
    [t("linux"), t("linuxDetail")],
  ];
  const more = PRODUCTS.filter((p) => p.id !== "desktop");
  return (
    <>
      <PageHero icon="computer" eyebrow={t("eyebrow")} tint="sand" person="stand" title={t("title")} actions={<Actions />}>
        {t("lead")}
      </PageHero>

      <Section>
        <Status product={desktop} />
        {!DOWNLOAD_URL && <p className="mt-4 max-w-2xl text-[15px] leading-7 text-[var(--site-muted)]">{t("comingSoon")}</p>}
        <h2 className="site-display mt-10 text-3xl sm:text-4xl">{t("platformsTitle")}</h2>
        <ul className="mt-8 grid gap-6 md:grid-cols-3">
          {platforms.map(([name, detail]) => (
            <li key={name} data-tint="sand" className="site-box flex flex-col p-6 sm:p-7">
              <SiteIcon name="computer" size={3} />
              <h3 className="site-display mt-5 text-2xl">{name}</h3>
              <p className="mt-2 flex-1 text-sm leading-6 text-[var(--site-muted)]">{detail}</p>
              {DOWNLOAD_URL && (
                <a href={DOWNLOAD_URL} className="site-btn mt-6 w-fit">
                  {t("downloadFor", { platform: name })}
                </a>
              )}
            </li>
          ))}
        </ul>
        <ul className="mt-10 max-w-2xl space-y-3">
          {desktop.points.map((pt) => (
            <Tick key={pt}>{pt}</Tick>
          ))}
        </ul>
      </Section>

      <section>
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <Eyebrow>{t("alsoTitle")}</Eyebrow>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {more.map((p) => (
              <li key={p.id} className="flex">
                <Link href={`/products/${p.id}`} data-tint={PRODUCT_LOOK[p.id].tint} className="site-box site-raise group flex w-full flex-col gap-3 p-5">
                  <span className="flex items-center gap-3">
                    <SiteIcon name={p.icon} size={2} />
                    <span className="min-w-0 flex-1 text-sm font-semibold">{p.name}</span>
                    <SiteIcon name="arrow" size={1.5} className="transition-transform duration-100 group-hover:translate-x-1" />
                  </span>
                  <span className="text-sm leading-6 text-[var(--site-muted)]">{p.line}</span>
                  <Status product={p} />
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
