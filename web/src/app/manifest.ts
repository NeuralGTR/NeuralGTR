import type { MetadataRoute } from "next";

import { THEME_COLORS } from "@/lib/theme";

/**
 * The web app manifest (docs/product/web.md#installing-the-web-app): lets a browser install NeuralGTR as an app
 * (Chrome and Edge's Install button, Add to Home Screen on phones), opening in its own window. No service worker:
 * browsers install without one, and the app needs the network for every reply anyway.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "NeuralGTR",
    short_name: "NeuralGTR",
    description: "Free, private AI chat. No account, and your chats stay in your browser.",
    start_url: "/",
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
      { name: "New chat", url: "/", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Code", url: "/code", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
