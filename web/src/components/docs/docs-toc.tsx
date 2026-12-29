"use client";

import { useEffect, useState } from "react";

import type { Heading } from "@/lib/docs/pages";

/**
 * A page's table of contents. On wide screens it marks the section being read: the last heading that has scrolled
 * above the top quarter of the window (none before the first one).
 */
export function DocsToc({ headings, label, title }: { headings: Heading[]; label: string; title?: string }) {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const els = headings.map((h) => document.getElementById(h.id)).filter((e): e is HTMLElement => !!e);
    if (!els.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight * 0.25;
      let current: string | null = null;
      for (const el of els) if (el.getBoundingClientRect().top <= line) current = el.id;
      // At the bottom of the page the last sections can't reach the line: mark the last one.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = els[els.length - 1].id;
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [headings]);

  return (
    <nav aria-label={label} className="docs-toc">
      {title && <p className="docs-toc-title">{title}</p>}
      <ul>
        {headings.map((h) => (
          <li key={h.id}>
            <a href={`#${h.id}`} data-depth={h.depth} aria-current={active === h.id ? "location" : undefined}>
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
