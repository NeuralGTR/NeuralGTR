import Link from "next/link";
import type { ReactNode } from "react";

import { AppLogo } from "@/components/ui/provider-logos";

import type { siteContent } from "./content";

/**
 * The website's shared pieces (docs/product/web.md#website): line icons in the app's style, section headings, page
 * tops, the app's screenshots, feature rows and point grids. Colours come from site.css, so they follow the theme.
 */

// 24x24 line paths, drawn like the app's icons (components/ui/icons.tsx).
const ICONS = {
  computer: ["M3 5h18v11H3z", "M8 20h8M12 16v4"],
  key: ["M14.5 9.5a4 4 0 1 0-5 3.9", "M9.5 13.4 3 20M6 17l2 2M14.5 9.5 21 3M18 6l2 2", "M10.5 6.5a1 1 0 1 1 0 .01"],
  cloud: ["M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18Z"],
  terminal: ["M3 5h18v14H3z", "M7 10l3 2.5L7 15M12.5 15H17"],
  phone: ["M7 3h10v18H7z", "M11 18h2"],
  browser: ["M3 5h18v14H3z", "M3 9h18M6 7h.01M8.5 7h.01"],
  chat: ["M4 5h16v11H9l-5 4z"],
  code: ["M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"],
  lock: ["M5 11h14v10H5z", "M8 11V8a4 4 0 0 1 8 0v3", "M12 15v2"],
  team: ["M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z", "M2.5 20a6.5 6.5 0 0 1 13 0", "M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6.5 6.5 0 0 1 3.5 6"],
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z", "M16 16l5 5"],
  doc: ["M6 3h8l4 4v14H6z", "M14 3v4h4M9 12h6M9 16h6"],
  chart: ["M4 4v16h16", "M8 16v-4M12 16V8M16 16v-6"],
  mic: ["M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z", "M5 11a7 7 0 0 0 14 0M12 18v3"],
  bookmark: ["M6 3h12v18l-6-4-6 4z"],
  heart: ["M12 20s-8-4.6-8-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.8C20 15.4 12 20 12 20Z"],
  globe: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"],
  bolt: ["M13 3 5 13h6l-1 8 8-10h-6z"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  cross: ["M6 6l12 12M18 6 6 18"],
  arrow: ["M5 12h14M13 6l6 6-6 6"],
  question: ["M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14", "M12 17.5h.01"],
  play: ["M8 5v14l11-7z"],
  pause: ["M8 5v14M16 5v14"],
  menu: ["M4 7h16M4 12h16M4 17h16"],
  mail: ["M3 5h18v14H3z", "M3 7l9 6 9-6"],
  shield: ["M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z", "M9 12l2 2 4-4"],
} as const;

export type SiteIconName = keyof typeof ICONS;

/** A line icon; `size` is a scale where 1 is 8px. Decorative unless given a `label`. */
export function SiteIcon({ name, size = 3, label, className = "" }: { name: SiteIconName; size?: number; label?: string; className?: string }) {
  const px = Math.round(size * 8);
  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {ICONS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export const wrap = "mx-auto w-full max-w-6xl px-4 sm:px-6";
export const lead = "mt-5 max-w-2xl text-lg leading-8 text-[var(--site-muted)] text-pretty sm:text-xl sm:leading-8";

/** A section heading: display title, optional lead. */
export function Heading({ title, children, center = false }: { title: ReactNode; children?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? "mx-auto flex max-w-3xl flex-col items-center text-center" : ""}>
      <h2 className="site-display text-[2.25rem] text-balance sm:text-[3.5rem]">{title}</h2>
      {children && <p className={`${lead} ${center ? "mx-auto" : ""}`}>{children}</p>}
    </div>
  );
}

/** A small glass tile holding a line icon. */
export function IconChip({ name, size = "md" }: { name: SiteIconName; size?: "sm" | "md" }) {
  return (
    <span className={`site-glass flex shrink-0 items-center justify-center ${size === "sm" ? "size-10 rounded-xl" : "size-12 rounded-2xl"}`}>
      <SiteIcon name={name} size={size === "sm" ? 2.25 : 2.75} />
    </span>
  );
}

/** The top of every page but the home page: the page's title and lead, centred over the soft wash of colour. */
export function PageHero({ icon, title, children, actions }: { icon: SiteIconName; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <section className="site-aura">
      <div className={`${wrap} flex flex-col items-center pt-14 pb-6 text-center sm:pt-24 sm:pb-10`}>
        <IconChip name={icon} />
        <h1 className="site-display mt-8 max-w-4xl text-[2.6rem] text-balance sm:text-7xl">{title}</h1>
        {children && <p className={`${lead} mx-auto`}>{children}</p>}
        {actions && <div className="mt-9 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">{actions}</div>}
      </div>
    </section>
  );
}

/** A feature told in two columns: the words on one side, a screenshot of the app doing it on the other (sides alternate). */
export function FeatureRow({ title, children, more, screen, flip = false }: { title: string; children: ReactNode; more?: [string, string]; screen: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
      <div className={flip ? "lg:order-2" : ""}>
        <h3 className="site-display text-[2rem] text-balance sm:text-5xl">{title}</h3>
        <div className="mt-5 space-y-4 text-lg leading-8 text-[var(--site-muted)] text-pretty">{children}</div>
        {more && (
          <div className="mt-8">
            <MoreLink href={more[0]}>{more[1]}</MoreLink>
          </div>
        )}
      </div>
      <div>{screen}</div>
    </div>
  );
}

/** A grid of short points, each a glass card with an icon. */
export function PointGrid({ items, columns = 3 }: { items: { icon: SiteIconName; title: string; body: string }[]; columns?: 2 | 3 | 4 }) {
  const cols = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[columns];
  return (
    <ul className={`grid gap-4 ${cols}`}>
      {items.map((f) => (
        <li key={f.title} className="site-glass site-card p-6 sm:p-7">
          <IconChip name={f.icon} size="sm" />
          <p className="mt-5 font-semibold">{f.title}</p>
          <p className="mt-1.5 text-[15px] leading-6 text-[var(--site-muted)]">{f.body}</p>
        </li>
      ))}
    </ul>
  );
}

/** A list line with a tick. */
export function Tick({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-3 text-[15px] leading-6 sm:text-base">
      <span aria-hidden className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--site-text)] text-[var(--site-bg)]">
        <SiteIcon name="check" size={1.5} />
      </span>
      <span>{children}</span>
    </li>
  );
}

/** A link to another page of the site. */
export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-[15px] font-medium underline decoration-[var(--site-line-strong)] underline-offset-4 hover:decoration-[var(--site-text)]">
      {children}
    </Link>
  );
}

/** A section of a page. */
export function Section({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`${wrap} py-20 sm:py-32 ${className}`}>
      {children}
    </section>
  );
}

/** A local model server's mark: its logo, or a line icon where it has none (ENGINES in content.ts). */
export function EngineMark({ engine, size = 15 }: { engine: ReturnType<typeof siteContent>["ENGINES"][number]; size?: number }) {
  if (engine.logo) return <AppLogo name={engine.logo} size={size} />;
  return engine.icon ? <SiteIcon name={engine.icon} size={size / 8} /> : null;
}
