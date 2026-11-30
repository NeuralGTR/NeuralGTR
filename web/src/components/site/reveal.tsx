"use client";

import { type ReactNode, useEffect, useRef } from "react";

/**
 * Eases its content up the first time it scrolls into view (site.css, [data-reveal]). The content is hidden only once
 * this script runs, so a page whose scripts never load (a failed or stale chunk) still shows everything. Content
 * already in view when the script runs stays as it is; with reduced motion the content simply shows.
 */
export function Reveal({ children, className = "", delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || el.hasAttribute("data-in")) return;
    // Hiding what is already on screen would make it blink; same line as the observer's margin below.
    if (el.getBoundingClientRect().top < window.innerHeight * 0.9) return;
    el.setAttribute("data-reveal", "");
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        el.setAttribute("data-in", "");
        io.disconnect();
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      // Re-run (Strict Mode, Fast Refresh) or unmounted before it was seen: undo the hiding; a re-run decides again.
      el.removeAttribute("data-reveal");
    };
  }, []);
  return (
    <div ref={ref} className={className} style={delay ? ({ "--reveal-delay": `${delay}s` } as React.CSSProperties) : undefined}>
      {children}
    </div>
  );
}
