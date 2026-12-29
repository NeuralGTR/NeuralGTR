import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { locale as rootLocale } from "next/root-params";
import { notFound } from "next/navigation";
import { getMessages, getTranslations } from "next-intl/server";

import { I18nProvider } from "@/components/i18n/i18n-provider";
import { SHARE_IMAGES } from "@/components/site/seo";

import { isLocale } from "@/lib/i18n/locale";
import { pickMessages, WEBSITE_CLIENT_MESSAGES } from "@/lib/i18n/website-messages";
import { CDN_META, cdnBase } from "@/lib/cdn";
import { DESKTOP_SCRIPT } from "@/lib/desktop/desktop-script";
import { SITE_URL } from "@/lib/site-url";
import { THEME_COLORS, THEME_SCRIPT } from "@/lib/theme";
import { LOCALES } from "@/messages/locales";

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

/** What people search for when they'd want NeuralGTR. Read by some engines; not shown to users. */
const KEYWORDS = [
  "private AI workspace",
  "local AI",
  "run LLM locally",
  "local LLM app",
  "open-source AI chat",
  "AI coding agent",
  "bring your own API key",
  "OpenAI-compatible",
  "GGUF",
  "llama.cpp",
  "Ollama",
  "LM Studio",
  "ChatGPT alternative",
  "free AI app",
] as const;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("common.meta");
  const DESCRIPTION = t("description");
  const verify = (name: string) => process.env[name]?.trim() || undefined;
  const bing = verify("NEURALGTR_BING_SITE_VERIFICATION");
  return {
    // Canonical links, share cards and structured data name the public site (lib/site-url.ts). Pages under the
    // website set their own title, description and canonical (components/site/seo.ts); signed-in pages set noindex.
    metadataBase: new URL(SITE_URL),
    title: APP_NAME,
    applicationName: APP_NAME,
    description: DESCRIPTION,
    keywords: [...KEYWORDS],
    // Icons come from app/icon.png, apple-icon.png and favicon.ico.
    openGraph: { type: "website", title: APP_NAME, description: DESCRIPTION, siteName: APP_NAME, images: SHARE_IMAGES.openGraph },
    twitter: { card: "summary_large_image", title: APP_NAME, description: DESCRIPTION, images: SHARE_IMAGES.twitter },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-snippet": -1, "max-image-preview": "large", "max-video-preview": -1 },
    },
    // Search Console and Bing Webmaster Tools ownership checks (docs/product/web.md#search-engines-and-ai-crawlers).
    verification: { google: verify("NEURALGTR_GOOGLE_SITE_VERIFICATION"), other: bing ? { "msvalidate.01": bing } : undefined },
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

/** Every page is prerendered once per language; the proxy picks the copy a request gets (lib/i18n/routing.ts). */
export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function RootLayout({ children }: LayoutProps<"/[locale]">) {
  const locale = await rootLocale();
  if (!isLocale(locale)) notFound();
  const messages = await getMessages();
  return (
    // suppressHydrationWarning: the inline script sets data-theme before React hydrates.
    <html lang={locale} suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      {/* Nothing in here may come from a "use client" file (docs/product/web.md#nothing-in-head-waits). */}
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Marks <html data-desktop> inside NeuralGTR Desktop, before first paint (lib/desktop/desktop-script.ts). */}
        <script dangerouslySetInnerHTML={{ __html: DESKTOP_SCRIPT }} />
        {/* Where the page loads Pyodide, Mermaid and the voice libraries from (lib/cdn.ts, NEURALGTR_CDN_URL). */}
        <meta name={CDN_META} content={cdnBase(process.env.NEURALGTR_CDN_URL)} />
      </head>
      <body className="flex min-h-full flex-col">
        {/* Only what the website's client parts read; the app's pages add the rest (components/i18n/app-i18n-provider.tsx). */}
        <I18nProvider locale={locale} messages={pickMessages(messages, WEBSITE_CLIENT_MESSAGES)}>
          {children}
        </I18nProvider>
      </body>
    </html>
  );
}
