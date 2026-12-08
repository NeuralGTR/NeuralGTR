import { AnalyticsBeacon } from "@/components/analytics/analytics-beacon";
import { AppI18nProvider } from "@/components/i18n/app-i18n-provider";

/** Every message catalog for this part of the app (docs/product/i18n.md#what-each-page-loads). */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AppI18nProvider>
      {children}
      <AnalyticsBeacon />
    </AppI18nProvider>
  );
}
