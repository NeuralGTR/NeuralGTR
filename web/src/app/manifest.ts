import type { MetadataRoute } from "next";

import { getTranslations } from "next-intl/server";

import { THEME_COLORS } from "@/lib/theme";

/**
 * The web app manifest (docs/product/web.md#installing-the-web-app): lets a browser install NeuralGTR as an app
 * (Chrome and Edge's Install button, Add to Home Screen on phones), opening in its own window. No service worker:
 * browsers install without one, and the app needs the network for every reply anyway. The id stays "/" so apps
 * installed before the chat moved to /app (2026-11-29) stay the same app; they open at /app now.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const t = await getTranslations("common.meta");
  return {
    id: "/",
    name: "NeuralGTR",
    short_name: "NeuralGTR",
    description: t("shortDescription"),
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: THEME_COLORS.dark,
    theme_color: THEME_COLORS.dark,
    categories: ["productivity", "developer tools"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // The mark sits well inside the safe zone of the dark square, so the same picture works when masked.
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: t("newChat"), url: "/app", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: t("code"), url: "/app/code", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
