"use client";

import { useTranslations } from "next-intl";
import { SiteLink as Link } from "@/components/site/site-link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SiteIcon } from "@/components/site/parts";
import { CloseIcon } from "@/components/ui/icons";
import { docsHref } from "@/lib/docs/links";
import type { DocSection } from "@/lib/docs/pages";

import { SECTION_ICONS } from "./section-icons";

export interface NavGroup {
  id: DocSection;
  label: string;
  pages: { slug: string; title: string }[];
}

/** The page's slug from the address (`/docs/x` on one host, `/x` on the docs host); null on the docs home. */
function currentSlug(pathname: string, base: string): string | null {
  const rest =
    base && pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  return rest.replace(/^\/+|\/+$/g, "") || null;
}

export function Groups({
  groups,
  base,
  slug,
  onPick,
}: {
  groups: NavGroup[];
  base: string;
  slug: string | null;
  onPick?: () => void;
}) {
  const t = useTranslations("docs.site");
  return (
    <nav aria-label={t("docsNav")}>
      <Link
        href={docsHref(null, base)}
        onClick={onPick}
        className="docs-home-link"
        aria-current={slug === null ? "page" : undefined}
      >
        <SiteIcon name="doc" size={2} />
        {t("home")}
      </Link>
      {groups.map((g) => (
        <div key={g.id} className="docs-group">
          <h2 className="docs-group-title">
            <SiteIcon name={SECTION_ICONS[g.id]} size={2} />
            {g.label}
          </h2>
          <ul>
            {g.pages.map((p) => (
              <li key={p.slug}>
                <Link
                  href={docsHref(p.slug, base)}
                  onClick={onPick}
                  className="docs-link"
                  aria-current={slug === p.slug ? "page" : undefined}
                >
                  {p.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/** The sidebar on wide screens. `Groups` with no slug is its fallback while the address is not known yet. */
export function DocsSidebar({
  groups,
  base,
}: {
  groups: NavGroup[];
  base: string;
}) {
  return (
    <Groups
      groups={groups}
      base={base}
      slug={currentSlug(usePathname(), base)}
    />
  );
}

/**
 * Below the header on phones and tablets: a Menu button that opens the pages as a sheet, beside where the reader is
 * (section › page). The sheet closes on a pick, on Escape and on the backdrop.
 */
export function DocsMobileBar({
  groups,
  base,
}: {
  groups: NavGroup[];
  base: string;
}) {
  const t = useTranslations("docs.site");
  const pathname = usePathname();
  const slug = currentSlug(pathname, base);
  const [open, setOpen] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  const group = groups.find((g) => g.pages.some((p) => p.slug === slug));
  const page = group?.pages.find((p) => p.slug === slug);

  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // The sheet is the bar's sibling, not its child: the sticky bar's z-index would keep it under the header.
  return (
    <>
      <div className="sticky top-[var(--d-header)] z-20 flex h-11 items-center gap-3 border-b border-[var(--d-line)] bg-[var(--d-bg)] px-4 sm:px-6 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className="docs-quiet -ml-2 shrink-0 text-[var(--d-text)]!"
        >
          <SiteIcon name="menu" size={2.25} />
          {t("menu")}
        </button>
        {page && group && (
          <p className="flex min-w-0 items-center gap-1.5 text-sm text-[var(--d-muted)]">
            <span className="shrink-0">{group.label}</span>
            <SiteIcon name="arrow" size={1.5} className="shrink-0 opacity-60" />
            <span className="truncate text-[var(--d-text)]">{page.title}</span>
          </p>
        )}
      </div>
      {open && (
        <div
          className="docs-sheet lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={t("docsNav")}
        >
          <div className="docs-sheet-backdrop" onClick={() => setOpen(false)} />
          <div className="docs-sheet-panel">
            <div className="flex h-14 items-center justify-between border-b border-[var(--d-line)] px-5">
              <span className="text-sm font-semibold">
                {t("documentation")}
              </span>
              <button
                ref={close}
                type="button"
                onClick={() => setOpen(false)}
                className="docs-quiet -mr-2 px-2!"
                aria-label={t("closeMenu")}
              >
                <CloseIcon size={18} />
              </button>
            </div>
            <div className="px-5 py-5">
              <Groups
                groups={groups}
                base={base}
                slug={slug}
                onPick={() => setOpen(false)}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
