import Link from "next/link";
import type { ReactNode } from "react";

import { LogoLockup } from "@/components/ui/icons";
import { DOWNLOAD_URL, SOURCE_URL } from "@/lib/site";

import { PAGES, PRODUCTS, type Product } from "./content";
import { Person } from "./people";
import type { PersonName } from "./people-data";
import { PRODUCT_LOOK, SiteIcon } from "./parts";
import { PhoneMenu } from "./phone-menu";
import { ThemeSwitch } from "./theme-switch";

/**
 * The website's header and footer (app/(site)/layout.tsx). The header's Products menu opens on hover or keyboard
 * focus (site.css); on phones every page is in one menu.
 */

const wrap = "mx-auto w-full max-w-6xl px-4 sm:px-6";
const navLink = "rounded-full px-3.5 py-2 text-sm font-medium text-[var(--site-muted)] hover:bg-[var(--site-fill)] hover:text-[var(--site-text)]";

/** A product's availability, honestly: "Available now" only for what anyone can use today. */
export function Status({ product, className = "" }: { product: Product; className?: string }) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs ${product.available ? "bg-[var(--site-text)] text-[var(--site-bg)]" : "bg-[var(--site-fill)] text-[var(--site-muted)]"} ${className}`}
    >
      <span className={`size-1.5 rounded-full bg-current ${product.available ? "site-pulse" : ""}`} /> {product.status}
    </span>
  );
}

/** The two ways in: the download leads once there is one; until then the browser app does. */
export function Actions() {
  const ghost = "site-btn site-ghost";
  const open = (style: string) => (
    <Link href="/app" className={style}>
      Open in your browser <SiteIcon name="arrow" size={2} />
    </Link>
  );
  if (DOWNLOAD_URL) {
    return (
      <>
        <a href={DOWNLOAD_URL} className="site-btn">
          Download for free
        </a>
        {open(ghost)}
      </>
    );
  }
  return (
    <>
      {open("site-btn")}
      <span aria-disabled="true" className={ghost}>
        Desktop app · Coming soon
      </span>
    </>
  );
}

function ProductsMenu() {
  return (
    <div className="site-menu-trigger relative">
      <Link href="/products" aria-haspopup="true" className={`${navLink} flex items-center gap-1.5`}>
        Products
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
              {p.available && <span className="ml-auto shrink-0 rounded-full bg-[var(--site-text)] px-2 py-0.5 text-[11px] text-[var(--site-bg)]">Now</span>}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 bg-[var(--site-bg)]">
      <div className={`${wrap} grid h-16 grid-cols-[1fr_auto] items-center gap-3 lg:grid-cols-[1fr_auto_1fr]`}>
        <Link href="/" aria-label="NeuralGTR home" className="w-fit shrink-0">
          <LogoLockup height={26} />
        </Link>
        <nav aria-label="Site" className="hidden items-center gap-0.5 lg:flex">
          <ProductsMenu />
          {PAGES.filter((p) => ["/how-it-works", "/compare", "/privacy", "/teams"].includes(p.href)).map((p) => (
            <Link key={p.href} href={p.href} className={navLink}>
              {p.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center justify-end gap-1">
          <Link href="/app" className="site-btn min-h-9! px-4! text-sm!">
            Open the app
          </Link>
          <PhoneMenu />
        </div>
      </div>
    </header>
  );
}

type FooterLink = { label: string; href: string } | { label: string; soon: true };

const FOOTER: { title: string; links: FooterLink[] }[] = [
  { title: "Products", links: PRODUCTS.map((p) => ({ label: p.name, href: `/products/${p.id}` })) },
  { title: "Learn", links: PAGES.filter((p) => p.href !== "/products").map((p) => ({ label: p.label, href: p.href })) },
  {
    title: "Get started",
    links: [
      { label: "Open the app", href: "/app" },
      { label: "Open Code", href: "/app/code" },
      DOWNLOAD_URL ? { label: "Download", href: DOWNLOAD_URL } : { label: "Download", soon: true },
      { label: "Sign in", href: "/login" },
      { label: "Create an account", href: "/login?mode=signup" },
    ],
  },
  // Only once the repository is public: until then nothing here may call the code open source (lib/site.ts).
  ...(SOURCE_URL
    ? [
        {
          title: "Open source",
          links: [
            { label: "Source code", href: SOURCE_URL },
            { label: "License: AGPL-3.0", href: `${SOURCE_URL}/blob/main/LICENSE` },
          ],
        },
      ]
    : []),
];

function FooterItem({ link }: { link: FooterLink }) {
  const style = "text-sm text-[var(--site-muted)] hover:text-[var(--site-text)] hover:underline";
  if ("soon" in link) return <span className="text-sm text-[var(--site-muted)] opacity-60">{link.label} · Soon</span>;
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
  return (
    <footer className="site-sunk mt-auto">
      <div className={`${wrap} grid gap-12 py-16 lg:grid-cols-[1.2fr_2fr]`}>
        <div className="max-w-xs">
          <LogoLockup height={24} />
          <p className="mt-4 text-sm leading-6 text-[var(--site-muted)]">
            A free AI workspace for models on your own computer, and any other model you choose. Private by default, no account
            needed.
          </p>
        </div>
        <nav aria-label="Footer" className={`grid grid-cols-2 gap-x-6 gap-y-10 ${SOURCE_URL ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
          {FOOTER.map((col) => (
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
          <p>© 2026 NeuralGTR. Free, with no ads, and we don&apos;t train on your chats.</p>
          <ThemeSwitch />
        </div>
      </div>
    </footer>
  );
}

const CROWD: PersonName[] = ["walk", "talk", "chair", "wave", "arms", "point", "stand"];

/** The end of every page: a call to action over a row of people. */
export function EndCta({ title = "Try it in your browser now.", children }: { title?: ReactNode; children?: ReactNode }) {
  return (
    <section className={`${wrap} py-20 sm:py-28`}>
      <div className="site-invert flex flex-col items-center overflow-hidden rounded-[var(--site-radius)] px-6 pt-16 text-center sm:pt-24">
        <h2 className="site-display max-w-3xl text-[2.25rem] text-balance sm:text-6xl">{title}</h2>
        <p className="mt-5 max-w-xl text-lg text-[var(--site-muted)] text-pretty">
          {children ??
            (DOWNLOAD_URL
              ? "Free, with no account. Download the desktop app to run models on your own computer."
              : "No account, no download. The desktop app with local models follows as soon as it's out.")}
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
