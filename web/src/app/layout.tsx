import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { getLocale, getMessages, getTranslations } from "next-intl/server";

import { I18nProvider } from "@/components/i18n/i18n-provider";

import { DESKTOP_SCRIPT } from "@/lib/desktop/desktop-app";
import { THEME_COLORS, THEME_SCRIPT } from "@/lib/theme";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** The product name: a brand, the same in every language. */
const APP_NAME = "NeuralGTR";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common.meta");
  const DESCRIPTION = t("description");
  return {
    title: APP_NAME,
    description: DESCRIPTION,
    // Icons and the share banner come from app/icon.png, apple-icon.png, favicon.ico and opengraph-image.png.
    openGraph: { title: APP_NAME, description: DESCRIPTION, siteName: "NeuralGTR" },
    twitter: { card: "summary_large_image", title: APP_NAME, description: DESCRIPTION },
    // Installed from Safari's Add to Home Screen, the app opens in its own window (app/manifest.ts for the rest).
    appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: "black-translucent" },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const locale = await getLocale();
  const messages = await getMessages();
  return (
    // suppressHydrationWarning: the inline script sets data-theme before React hydrates.
    <html lang={locale} suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Marks <html data-desktop> inside NeuralGTR Desktop, before first paint (lib/desktop/desktop-app.ts). */}
        <script dangerouslySetInnerHTML={{ __html: DESKTOP_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <I18nProvider locale={locale} messages={messages}>
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
