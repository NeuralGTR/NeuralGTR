import { readdirSync } from "node:fs";

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { DEFAULT_LOCALE, LOCALES } from "./src/messages/locales";

// UI strings (docs/product/i18n.md): next-intl reads the request's locale and catalog from src/lib/i18n/request.ts,
// and writes a `.d.json.ts` beside each English catalog so a message's ICU arguments are typed (gitignored).
const withNextIntl = createNextIntlPlugin({
  requestConfig: "./src/lib/i18n/request.ts",
  experimental: {
    createMessagesDeclaration: readdirSync("./src/messages/en")
      .filter((f) => f.endsWith(".json"))
      .map((f) => `./src/messages/en/${f}`),
  },
});

// A new id for every build (or NEURALGTR_BUILD_ID, e.g. a commit, so instances of one deploy agree).
// It is baked into the page code and the server; an older tab sees /api/version answer with a
// different one and offers a reload (src/lib/app-version.ts, docs/product/web.md#updates).
const buildId = process.env.NEURALGTR_BUILD_ID || Date.now().toString(36);

const nextConfig: NextConfig = {
  env: { NEURALGTR_BUILD: buildId },
  // `NEXT_OUTPUT=standalone npm run build` makes a self-contained server for the Docker image (web/Dockerfile).
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // The docs site's pages are read from disk at run time (lib/server/docs/store.ts), so the standalone server needs them.
  outputFileTracingIncludes: { "/*": ["./content/docs/**/*"] },
  // The desktop app's server is bound to 127.0.0.1 (desktop/src/policy.ts), and Next sends the proxy's rewrites there as
  // localhost, which that server takes for another host's and forwards back to itself in a loop ("Bad gateway"). Its
  // build (desktop/scripts/build-web.mjs) turns that normalizing off; src/proxy.ts builds its addresses from request.url.
  skipProxyUrlNormalize: process.env.NEXT_SKIP_PROXY_URL_NORMALIZE === "1",
  // The desktop app's build (desktop/scripts/build-web.mjs) serves images as they are: its server is on this computer,
  // and leaving out sharp (a native module for one processor) lets one build serve every processor's app.
  // GitHub pictures on /contributors go through this server's image optimizer, so a visitor's browser never calls GitHub.
  images: {
    unoptimized: process.env.NEXT_IMAGES_UNOPTIMIZED === "1",
    remotePatterns: [{ protocol: "https", hostname: "avatars.githubusercontent.com", pathname: "/u/**" }],
  },
  cacheComponents: true,
  partialPrefetching: true,
  // No "X-Powered-By: Next.js": don't advertise the framework and version to scanners.
  poweredByHeader: false,
  // No dev-only Next.js badge: it sat over the sidebar's Settings row. Build errors still show the overlay.
  devIndicators: false,
  experimental: {
    // The proxy (src/proxy.ts) buffers request bodies up to this size and silently cuts the rest, which broke
    // chats carrying video (16 MB of clip per request, lib/chat/attachments.ts; docs/project/decisions.md).
    proxyClientMaxBodySize: "32mb",
    // The desktop app's build (desktop/scripts/build-web.mjs) keeps refreshed pages in memory only: written to disk they
    // would land inside the installed app, which breaks its signature (docs/product/desktop.md#nothing-is-written-into-the-app).
    isrFlushToDisk: process.env.NEXT_KEEP_CACHE_IN_MEMORY !== "1",
  },
  async headers() {
    // Security headers on every response (docs/operations/security.md#headers). The content policy is kept to
    // directives the chat's sandboxed previews can live with: a srcdoc frame inherits the page's policy,
    // and a preview may load scripts from anywhere. The admin host adds a strict one (src/lib/surface.ts).
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      // The mic (voice input) and location (Settings -> Location) are asked for by our own pages only.
      { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=()" },
    ];
    // Shared chat links are private by obscurity: ask search engines never to list them (docs/product/sharing.md#read-only-link).
    // no-referrer: links clicked inside a shared chat don't pass its secret URL on to other sites.
    const noindex = [
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ];
    // What a CDN in front (Cloudflare, docs/operations/hosting.md#caching) may keep; the changelog's feeds, robots and
    // the sitemap too (llms.txt sets its own). Next already marks /_next/static immutable for a year. The website's
    // pages are the same for everyone (prerendered, no cookies read), so the edge keeps them 10 minutes and serves a
    // stale copy while it refetches; browsers always check (max-age=0), so a deploy shows within minutes. Images and
    // icons outside /_next/static aren't hashed: an hour in browsers, a day at the edge. Pages for one browser or
    // account are never stored anywhere. /api and the desktop update feed (/updates) are left to their routes: a header here would replace theirs (the replies'
    // streams need `no-cache, no-transform`), and a CDN doesn't store them anyway.
    const page = [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=600, stale-while-revalidate=86400" }];
    const file = [{ key: "Cache-Control", value: "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800" }];
    const never = [{ key: "Cache-Control", value: "private, no-store" }];
    const cached = (paths: string[], headers: typeof page) => paths.map((source) => ({ source, headers }));
    // The website's and docs' pages, in English and under each other language's prefix (lib/i18n/routing.ts).
    const SITE_PAGES = ["/", "/how-it-works", "/products", "/products/:id", "/features", "/compare", "/privacy", "/teams", "/faq", "/local-models", "/download", "/contact", "/changelog/:path*", "/docs", "/docs/:path*"];
    const TRANSLATED = LOCALES.filter((l) => l !== DEFAULT_LOCALE).join("|");
    return [
      { source: "/:path*", headers: security },
      ...cached([...SITE_PAGES, ...SITE_PAGES.map((p) => `/:locale(${TRANSLATED})${p === "/" ? "" : p}`), "/robots.txt", "/sitemap.xml"], page),
      ...cached(
        ["/brand/:path*", "/site/:path*", "/icons/:path*", "/opengraph-image.png", "/twitter-image.png", "/icon.png", "/apple-icon.png", "/favicon.ico", "/manifest.webmanifest"],
        file,
      ),
      ...cached(["/app", "/app/:path*", "/account/:path*", "/admin/:path*", "/login", "/link", "/pair", "/pair/models", "/share/:path*"], never),
      { source: "/share/:path*", headers: noindex },
      { source: "/api/share/:path*", headers: noindex },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
