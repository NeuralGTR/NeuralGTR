import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { Breadcrumbs } from "@/components/site/breadcrumbs";
import { JsonLd } from "@/components/site/json-ld";
import { siteJsonLd } from "@/components/site/seo";
import { SiteFooter, SiteHeader } from "@/components/site/shell";
import { siteMap, siteNavigationJsonLd } from "@/components/site/site-map";
import { absoluteUrl } from "@/lib/site-url";
import type { Locale } from "@/messages";
import "@/components/site/site.css";

/** The website's pages (/, /how-it-works, /products/…, /compare, …): one header and footer around each. */
/** Each page names itself; the brand follows (components/site/seo.ts gives each page its title, description and canonical). */
export const metadata: Metadata = { title: { template: "%s · NeuralGTR", default: "NeuralGTR" } };

export default async function SiteLayout({ children }: LayoutProps<"/">) {
  const locale = (await getLocale()) as Locale;
  return (
    <div className="site flex min-h-dvh flex-col overflow-x-clip">
      <JsonLd data={siteJsonLd(locale)} />
      <JsonLd data={siteNavigationJsonLd(siteMap(locale), absoluteUrl)} />
      <SiteHeader />
      <Breadcrumbs />
      <main className="flex flex-1 flex-col">{children}</main>
      <SiteFooter />
    </div>
  );
}
