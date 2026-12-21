import { useLocale, useTranslations } from "next-intl";
import { SiteLink as Link } from "@/components/site/site-link";
import type { ReactNode } from "react";

import { LogoLockup } from "@/components/ui/icons";
import { docsBase } from "@/lib/docs/links";
import { docsUrl } from "@/lib/docs/url";
import { CONTACT_EMAIL, contactHref, DOWNLOAD_URL, SOURCE_URL } from "@/lib/site";

import { AnalyticsChoice } from "./analytics-choice";
import { LanguageMenu, LanguageSwitch } from "./language-switch";
import { type Product, siteContent } from "./content";
import { Person } from "./people";
import type { PersonName } from "./people-data";
import { PRODUCT_LOOK, SiteIcon } from "./parts";
import { MenuTrigger } from "./menu-trigger";
import { PhoneMenu } from "./phone-menu";
import { SocialLinks } from "./social";
import { ThemeSwitch } from "./theme-switch";

/**
 * The website's header and footer (app/[locale]/(site)/layout.tsx). The header's Products menu opens on hover or keyboard
 * focus (site.css) and closes once a link in it is followed (menu-trigger.tsx); on phones every page is in one menu.
 */

const wrap = "mx-auto w-full max-w-6xl px-4 sm:px-6";
const navLink = "rounded-full px-3.5 py-2 text-sm font-medium text-[var(--site-muted)] hover:bg-[var(--site-fill)] hover:text-[var(--site-text)]";

/** A product that isn't out yet says so in plain text; one anyone can use today needs no label. */
export function Status({ product, className = "" }: { product: Product; className?: string }) {
  if (product.available) return null;
  return <span className={`block text-sm text-[var(--site-muted)] ${className}`}>{product.status}</span>;
}

/** The two ways in: the download leads once there is one; until then the browser app does. */
export function Actions() {
  const t = useTranslations("site.shell");
  const ghost = "site-btn site-ghost";
  const open = (style: string) => (
    <Link href="/app" className={style}>
      {t("openInYourBrowser")}
    </Link>
  );
  if (DOWNLOAD_URL) {
    return (
      <>
        <Link href="/download" className="site-btn">
          {t("downloadForFree")}
        </Link>
        {open(ghost)}
      </>
    );
  }
  return (
    <>
      {open("site-btn")}
      <Link href="/download" className={ghost}>
        {t("desktopAppComingSoon")}
      </Link>
    </>
  );
}

function ProductsMenu() {
  const { PRODUCTS } = siteContent(useLocale());
  const t = useTranslations("site.shell");
  return (
    <MenuTrigger>
      <Link href="/products" aria-haspopup="true" className={`${navLink} flex items-center gap-1.5`}>
        {t("products")}
        <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M1 1l4 4 4-4" />
        </svg>
      </Link>
      {/* pt-3 bridges the gap so the menu stays open while the pointer moves down into it. */}
      <div className="site-menu absolute left-0 top-full z-40 w-[27rem] pt-3">
        <div className="site-box site-strong bg-[var(--site-panel-2)]! p-2">
          {PRODUCTS.map((p) => (
            <Link key={p.id} href={`/products/${p.id}`} className="flex items-start gap-3 rounded-2xl p-3 hover:bg-[var(--site-fill)] focus-visible:bg-[var(--site-fill)]">
              <span data-tint={PRODUCT_LOOK[p.id].tint} className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--tile)]">
                <SiteIcon name={p.icon} size={2} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{p.name}</span>
                <span className="block text-xs leading-5 text-[var(--site-muted)]">{p.line}</span>
              </span>
              {/* Only the exception is marked: what isn't out yet. */}
              {!p.available && <span className="ml-auto shrink-0 rounded-full bg-[var(--site-fill)] px-2 py-0.5 text-[11px] text-[var(--site-muted)]">{t("soon")}</span>}
            </Link>
          ))}
        </div>
      </div>
    </MenuTrigger>
  );
}

export function SiteHeader() {
  const { PAGES, PRODUCTS } = siteContent(useLocale());
  const t = useTranslations("site.shell");
  return (
    <header className="sticky top-0 z-30 bg-[var(--site-bg)]">
      <div className={`${wrap} grid h-16 grid-cols-[1fr_auto] items-center gap-3 lg:grid-cols-[1fr_auto_1fr]`}>
        <Link href="/" aria-label={t("neuralgtrHome")} className="w-fit shrink-0">
          <LogoLockup height={26} />
        </Link>
        <nav aria-label={t("site")} className="hidden items-center gap-0.5 lg:flex">
          <ProductsMenu />
          {PAGES.filter((p) => ["/how-it-works", "/local-models", "/compare", "/privacy", "/teams"].includes(p.href)).map((p) => (
            <Link key={p.href} href={p.href} className={navLink}>
              {p.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center justify-end gap-1">
          <LanguageMenu />
          <Link href="/app" className="site-btn min-h-9! px-4! text-sm!">
            {t("openTheApp")}
          </Link>
          <PhoneMenu pages={PAGES.map(({ href, label }) => ({ href, label }))} products={PRODUCTS.map(({ id, icon, name }) => ({ id, icon, name }))} />
        </div>
      </div>
    </header>
  );
}

type FooterLink = { label: string; href: string };

function FooterItem({ link }: { link: FooterLink }) {
  const style = "text-sm text-[var(--site-muted)] hover:text-[var(--site-text)] hover:underline";
  return link.href.startsWith("/") ? (
    <Link href={link.href} className={style}>
      {link.label}
    </Link>
  ) : (
    <a href={link.href} className={style}>
      {link.label}
    </a>
  );
}

export function SiteFooter() {
  const t = useTranslations("site.shell");
  const { PAGES, PRODUCTS } = siteContent(useLocale());
  const page = (href: string): FooterLink => ({ label: PAGES.find((p) => p.href === href)!.label, href });
  const resources = ["/faq", "/changelog", "/contributors"];
  const company = ["/teams", "/contact", "/terms", "/privacy-policy"];
  // Learn takes every page not placed elsewhere, so a page added to PAGES is never missing from the footer.
  const placed = new Set(["/products", "/download", ...resources, ...company]);
  const footer: { title: string; links: FooterLink[] }[] = [
    { title: t("products"), links: PRODUCTS.map((p) => ({ label: p.name, href: `/products/${p.id}` })) },
    { title: t("learn"), links: PAGES.filter((p) => !placed.has(p.href)).map((p) => page(p.href)) },
    {
      title: t("getStarted"),
      links: [
        { label: t("openTheApp"), href: "/app" },
        { label: t("openCode"), href: "/app/code" },
        { label: t("download"), href: "/download" },
        { label: t("signIn"), href: "/login" },
        { label: t("createAnAccount"), href: "/login?mode=signup" },
      ],
    },
    {
      title: t("resources"),
      links: [
        // The docs site: /docs on one host, its own host otherwise (docs/product/docs-site.md#serving).
        { label: t("docs"), href: docsBase() ? "/docs" : docsUrl() },
        ...resources.map(page),
        // Only once the repository is public: until then nothing here may call the code open source (lib/site.ts).
        ...(SOURCE_URL
          ? [
              { label: t("sourceCode"), href: SOURCE_URL },
              { label: t("licenseAgpl30"), href: `${SOURCE_URL}/blob/main/LICENSE` },
            ]
          : []),
      ],
    },
    { title: t("company"), links: company.map(page) },
  ];
  return (
    <footer className="site-sunk mt-auto">
      <div className={`${wrap} grid gap-12 py-16 lg:grid-cols-[1fr_3fr]`}>
        <div className="max-w-xs">
          <LogoLockup height={24} />
          <p className="mt-4 text-sm leading-6 text-[var(--site-muted)]">
            {t("aFreeAiWorkspace")}
          </p>
        </div>
        <nav aria-label={t("footer")} className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 lg:grid-cols-5">
          {footer.map((col) => (
            <div key={col.title}>
              <h2 className="text-sm font-semibold">{col.title}</h2>
              <ul className="mt-4 space-y-3">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <FooterItem link={l} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-[var(--site-line)]">
        <div className={`${wrap} flex flex-col gap-4 py-6 text-xs text-[var(--site-muted)] sm:flex-row sm:items-center sm:justify-between`}>
          {/* A fixed year: the page is prerendered, and the first year of publication is what a notice needs. */}
          <p>{t("n2026NeuralgtrFreeWith")}</p>
          <div className="flex flex-wrap items-center gap-4">
            {/* The address as text on every page, so people and AI assistants can find how to reach us. */}
            <a href={contactHref()} className="hover:text-[var(--site-text)]">
              {CONTACT_EMAIL}
            </a>
            <SocialLinks label={t("followUs")} />
            <AnalyticsChoice className="hover:text-[var(--site-text)]" />
            <LanguageSwitch />
            <ThemeSwitch />
          </div>
        </div>
      </div>
    </footer>
  );
}

const CROWD: PersonName[] = ["walk", "talk", "chair", "wave", "arms", "point", "stand"];

/** The end of every page: a call to action over a row of people. */
export function EndCta({ title, children }: { title?: ReactNode; children?: ReactNode }) {
  const t = useTranslations("site.shell");
  return (
    <section className={`${wrap} py-20 sm:py-28`}>
      <div className="site-invert flex flex-col items-center overflow-hidden rounded-[var(--site-radius)] px-6 pt-16 text-center sm:pt-24">
        <h2 className="site-display max-w-3xl text-[2.25rem] text-balance sm:text-6xl">{title ?? t("tryItInYourBrowser")}</h2>
        <p className="mt-5 max-w-xl text-lg text-[var(--site-muted)] text-pretty">
          {children ??
            (DOWNLOAD_URL
              ? t("freeWithNoAccount")
              : t("noAccountNoDownload"))}
        </p>
        <div className="mt-9 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <Actions />
        </div>
        <div aria-hidden className="mt-14 flex h-40 w-full max-w-4xl items-end justify-center gap-2 sm:h-56 sm:gap-6">
          {CROWD.map((name, i) => (
            <Person
              key={name}
              name={name}
              delay={i * -0.7}
              className={`site-sway -mb-6 h-full w-auto ${i === 0 || i === CROWD.length - 1 ? "hidden sm:block" : ""}`}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
