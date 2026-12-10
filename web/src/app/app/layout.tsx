import type { Viewport } from "next";

import { AnalyticsBeacon } from "@/components/analytics/analytics-beacon";
import { AppI18nProvider } from "@/components/i18n/app-i18n-provider";

/**
 * Phones (docs/product/web.md#phones): the app draws under the notch and home indicator and pads itself with the
 * safe-area insets (installed from Safari it runs with a translucent status bar), and on Android the on-screen
 * keyboard shrinks the page, so the header and message box stay in view while typing.
 */
export const viewport: Viewport = { viewportFit: "cover", interactiveWidget: "resizes-content" };

/** Every message catalog for this part of the app (docs/product/i18n.md#what-each-page-loads). */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AppI18nProvider>
      {children}
      <AnalyticsBeacon />
    </AppI18nProvider>
  );
}
