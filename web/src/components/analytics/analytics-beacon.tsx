"use client";

import { useReportWebVitals } from "next/web-vitals";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import { track, trackLeave, trackPageview, trackVital } from "@/lib/analytics/client";
import { VITALS, type Vital } from "@/lib/analytics/events";

const isVital = (name: string): name is Vital => (VITALS as readonly string[]).includes(name);

/** Stable across renders, so Next reports each metric once (next/web-vitals). */
const reportVital = (m: { name: string; value: number }) => {
  if (isVital(m.name)) trackVital(window.location.pathname, m.name, m.value);
};

/**
 * Counts this part of NeuralGTR (docs/product/analytics.md): a pageview on every address the page shows, how long
 * each stayed visible when the person moves on or leaves, and the page's web vitals. Renders nothing.
 */
export function AnalyticsBeacon() {
  const pathname = usePathname();
  const page = useRef<{ path: string; visibleMs: number; since: number | null } | null>(null);
  const first = useRef(true);

  useReportWebVitals(reportVital);

  useEffect(() => {
    const flush = () => {
      const p = page.current;
      if (!p) return;
      const ms = p.visibleMs + (p.since !== null ? performance.now() - p.since : 0);
      page.current = null;
      if (ms >= 500) trackLeave(p.path, ms);
    };
    flush();
    // Only the first page of a load has an outside referrer; moves inside the app are our own.
    trackPageview(pathname, first.current ? document.referrer : window.location.href);
    first.current = false;
    page.current = { path: pathname, visibleMs: 0, since: document.visibilityState === "visible" ? performance.now() : null };

    const onVisibility = () => {
      const p = page.current;
      if (!p) return;
      if (document.visibilityState === "hidden" && p.since !== null) {
        p.visibleMs += performance.now() - p.since;
        p.since = null;
      } else if (document.visibilityState === "visible" && p.since === null) {
        p.since = performance.now();
      }
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pathname]);

  useEffect(() => {
    // Downloads leave through `/download/<package>` (a redirect to the release's file), so the click is the count.
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      const url = link ? new URL(link.href, location.href) : null;
      const m = url?.origin === location.origin ? /^\/download\/(mac|windows|linux)/.exec(url.pathname) : null;
      if (m) track("download", { system: m[1] as "mac" | "windows" | "linux" });
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);

  useEffect(() => () => {
    // Unmounting (leaving this part of the site in the same tab): the last page's time.
    const p = page.current;
    if (p) trackLeave(p.path, p.visibleMs + (p.since !== null ? performance.now() - p.since : 0));
    page.current = null;
  }, []);

  return null;
}
