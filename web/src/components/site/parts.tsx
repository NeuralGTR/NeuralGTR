import Link from "next/link";
import type { ReactNode } from "react";

import { AppLogo } from "@/components/ui/provider-logos";

import type { ProductId, siteContent } from "./content";
import { Person } from "./people";
import type { PersonName } from "./people-data";

/**
 * The website's shared pieces (docs/product/web.md#website): line icons in the app's style, section headings, page
 * tops, and which tint and person each product and page gets. Colours come from site.css, so they follow the theme.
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

export type Tint = "sand" | "sage" | "sky" | "lilac" | "peach";

/** Each product's tint and person, so a product looks the same wherever it shows. */
export const PRODUCT_LOOK: Record<ProductId, { tint: Tint; person: PersonName }> = {
  desktop: { tint: "sand", person: "chair" },
  code: { tint: "sky", person: "think" },
  cli: { tint: "lilac", person: "squat" },
  extension: { tint: "sage", person: "point" },
  web: { tint: "peach", person: "wave" },
  phone: { tint: "sky", person: "walk" },
};

/** A small label above a heading: a dot and a word or two. */
export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <p className={`inline-flex items-center gap-2 text-sm font-medium text-[var(--site-muted)] ${className}`}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {children}
    </p>
  );
}

/** A section heading: eyebrow, display title, optional lead. */
export function Heading({ eyebrow, title, children, center = false }: { eyebrow: string; title: ReactNode; children?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? "mx-auto flex max-w-3xl flex-col items-center text-center" : ""}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="site-display mt-4 text-[2.25rem] text-balance sm:text-6xl">{title}</h2>
      {children && <p className={`${lead} ${center ? "mx-auto" : ""}`}>{children}</p>}
    </div>
  );
}

/** The top of every page but the home page: a tinted panel with the page's title and lead, and a person beside it. */
export function PageHero({
  icon,
  eyebrow,
  title,
  children,
  actions,
  tint = "sand",
  person = "stand",
}: {
  icon: SiteIconName;
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  tint?: Tint;
  person?: PersonName;
}) {
  return (
    <section className={`${wrap} pt-6 sm:pt-10`}>
      <div data-tint={tint} className="site-box grid items-end gap-6 overflow-hidden px-6 pt-10 sm:px-12 sm:pt-16 lg:grid-cols-[1fr_auto]">
        <div className="pb-10 sm:pb-16">
          <span className="mb-8 flex size-12 items-center justify-center rounded-full bg-[var(--site-bg)]">
            <SiteIcon name={icon} size={3} />
          </span>
          <Eyebrow>{eyebrow}</Eyebrow>
          <h1 className="site-display mt-4 max-w-3xl text-[2.5rem] text-balance sm:text-6xl">{title}</h1>
          {children && <p className={lead}>{children}</p>}
          {actions && <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">{actions}</div>}
        </div>
        <Person name={person} className="site-sway -mb-2 hidden h-72 w-auto self-end lg:block" />
      </div>
    </section>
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

/** A link to another page of the site, with an arrow. */
export function MoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="group inline-flex items-center gap-2 rounded-full bg-[var(--site-fill)] py-2 pr-3 pl-4 text-sm font-medium hover:bg-[var(--site-fill-2)]">
      {children}
      <span className="flex size-6 items-center justify-center rounded-full bg-[var(--site-text)] text-[var(--site-bg)] transition-transform duration-200 group-hover:translate-x-0.5">
        <SiteIcon name="arrow" size={1.5} />
      </span>
    </Link>
  );
}

/** A section of a page. */
export function Section({ children, className = "", id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`${wrap} py-20 sm:py-28 ${className}`}>
      {children}
    </section>
  );
}

/** A local model server's mark: its logo, or a line icon where it has none (ENGINES in content.ts). */
export function EngineMark({ engine, size = 15 }: { engine: ReturnType<typeof siteContent>["ENGINES"][number]; size?: number }) {
  if (engine.logo) return <AppLogo name={engine.logo} size={size} />;
  return engine.icon ? <SiteIcon name={engine.icon} size={size / 8} /> : null;
}
