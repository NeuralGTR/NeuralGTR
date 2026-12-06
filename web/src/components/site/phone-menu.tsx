"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname } from "next/navigation";

import type { Product } from "./content";
import { PRODUCT_LOOK, SiteIcon } from "./parts";

/**
 * Phones and small windows: every page in one menu (a plain <details>, so it opens before the script runs). The
 * header passes the pages and products in, so the site's words stay on the server instead of in the page's script.
 */
export function PhoneMenu({ pages: PAGES, products: PRODUCTS }: { pages: { href: string; label: string }[]; products: Pick<Product, "id" | "icon" | "name">[] }) {
  const t = useTranslations("site.phoneMenu");
  // Keyed by the page, so the menu closes after a link in it is followed (the layout stays mounted).
  const pathname = usePathname();
  return (
    <details key={pathname} className="group relative lg:hidden">
      <summary aria-label={t("menu")} className="flex size-11 cursor-pointer list-none items-center justify-center rounded-full hover:bg-[var(--site-fill)] [&::-webkit-details-marker]:hidden">
        <SiteIcon name="menu" size={3} />
      </summary>
      <div className="fixed inset-x-0 top-16 bottom-0 z-40 overflow-y-auto bg-[var(--site-bg)] px-4 pt-2 pb-10">
        <p className="px-2 pb-2 text-sm text-[var(--site-muted)]">{t("products")}</p>
        <div className="grid grid-cols-2 gap-2">
          {PRODUCTS.map((p) => (
            <Link
              key={p.id}
              href={`/products/${p.id}`}
              data-tint={PRODUCT_LOOK[p.id].tint}
              className="site-box flex min-h-20 flex-col justify-between gap-2 rounded-2xl! p-3 text-[15px] font-medium"
            >
              <SiteIcon name={p.icon} size={2.5} /> {p.name}
            </Link>
          ))}
        </div>
        <p className="px-2 pt-6 pb-2 text-sm text-[var(--site-muted)]">{t("learn")}</p>
        <div className="flex flex-col">
          {PAGES.filter((p) => p.href !== "/products").map((p) => (
            <Link key={p.href} href={p.href} className="site-display flex min-h-14 items-center border-b border-[var(--site-line)] px-2 text-2xl">
              {p.label}
            </Link>
          ))}
        </div>
      </div>
    </details>
  );
}
