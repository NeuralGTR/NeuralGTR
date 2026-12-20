import type { Metadata, MetadataRoute } from "next";

import { translator } from "@/lib/i18n/core";
import { languageAlternates, localePath } from "@/lib/i18n/routing";
import { CONTACT_EMAIL, DOWNLOAD_URL, SOCIAL_LINKS, SOURCE_URL } from "@/lib/site";
import { absoluteUrl, SITE_URL } from "@/lib/site-url";
import type { Surface } from "@/lib/surface";
import { DEFAULT_LOCALE, type Locale } from "@/messages";

import { siteMap } from "./site-map";
import { COMPARED_AS_OF, KEYS, type Mark, type Product, type ProductId, RIVALS, siteContent } from "./content";

/**
 * What search engines and AI crawlers read about the website (docs/product/web.md#search-engines-and-ai-crawlers):
 * robots.txt, llms.txt and llms-full.txt, each page's metadata and the JSON-LD on the pages. All of it is built from
 * the same words the pages show (content.ts and the `site` catalog), so it can't drift from them.
 */

const BRAND = "NeuralGTR";
const AGPL_URL = "https://www.gnu.org/licenses/agpl-3.0.html";
const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;

/** Never crawled or indexed: the app itself, its API and the signed-in pages (which also set noindex). */
export const PRIVATE_PATHS = ["/app", "/api", "/admin", "/account", "/login", "/link", "/pair", "/share"];

/**
 * Crawlers named on purpose, so a rule meant for "*" is plainly meant for them too: we want search engines, AI
 * search and AI assistants to read the website. Their user-agent tokens, as each company documents them.
 */
export const CRAWLERS = [
  "Googlebot",
  "Google-Extended",
  "Bingbot",
  "DuckDuckBot",
  "Applebot",
  "Applebot-Extended",
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "CCBot",
  "Bytespider",
  "Amazonbot",
  "meta-externalagent",
  "meta-externalfetcher",
  "FacebookBot",
  "DuckAssistBot",
  "MistralAI-User",
  "cohere-ai",
  "YouBot",
  "AI2Bot",
];

/**
 * robots.txt. Each private path is blocked exactly (`/app$`) and below it (`/app/`), so `/app` never blocks
 * `/apple-icon.png`. The admin console's host is never crawled at all.
 */
export function robotsFor(surface: Surface): MetadataRoute.Robots {
  if (surface === "admin") return { rules: { userAgent: "*", disallow: "/" } };
  const disallow = PRIVATE_PATHS.flatMap((p) => [`${p}$`, `${p}/`]);
  return {
    rules: [{ userAgent: ["*", ...CRAWLERS], allow: "/", disallow }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}

/** The website's pages besides the product pages (/products/<id>). */
export const SITE_PATHS = ["/", "/how-it-works", "/local-models", "/products", "/features", "/compare", "/privacy", "/teams", "/faq", "/contributors", "/contact", "/download", "/terms", "/privacy-policy"] as const;
export type SitePath = (typeof SITE_PATHS)[number];

/** The share banner (app/opengraph-image.png, twitter-image.png). Named here because a page's own openGraph replaces the layout's. */
export const SHARE_IMAGES = {
  openGraph: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: BRAND }],
  twitter: [{ url: "/twitter-image.png", width: 1200, height: 630, alt: BRAND }],
};

const url = (path: string) => `${SITE_URL}${path === "/" ? "/" : path}`;

/** A page's title and description from the `site` catalog (keys written out for the catalog test). */
function metaOf(path: SitePath, locale: Locale): { title: string; description: string } {
  const t = translator("site", locale);
  switch (path) {
    case "/":
      return { title: t("home.metaTitle"), description: t("home.metaDescription") };
    case "/how-it-works":
      return { title: t("howItWorks.metaTitle"), description: t("howItWorks.metaDescription") };
    case "/local-models":
      return { title: t("localModelsPage.metaTitle"), description: t("localModelsPage.metaDescription") };
    case "/download":
      return { title: t("download.metaTitle"), description: t("download.metaDescription") };
    case "/products":
      return { title: t("products.metaTitle"), description: t("products.metaDescription") };
    case "/features":
      return { title: t("features.metaTitle"), description: t("features.metaDescription") };
    case "/compare":
      return { title: t("compare.metaTitle"), description: t("compare.metaDescription") };
    case "/privacy":
      return { title: t("privacy.metaTitle"), description: t("privacy.metaDescription") };
    case "/teams":
      return { title: t("teams.metaTitle"), description: t("teams.metaDescription") };
    case "/faq":
      return { title: t("faq.metaTitle"), description: t("faq.metaDescription") };
    case "/contributors":
      return { title: t("contributors.metaTitle"), description: t("contributors.metaDescription") };
    case "/contact":
      return { title: t("contact.metaTitle"), description: t("contact.metaDescription") };
    case "/terms":
      return { title: t("legal.terms.metaTitle"), description: t("legal.terms.metaDescription") };
    case "/privacy-policy":
      return { title: t("legal.privacyPolicy.metaTitle"), description: t("legal.privacyPolicy.metaDescription") };
  }
}

/**
 * A page's metadata: its own title (the site layout adds " · NeuralGTR"; the home page's title is whole), description,
 * canonical address in its language, the other languages' addresses and share cards.
 */
export function pageMetadata(path: string, title: string, description: string, absolute = false, locale: Locale = DEFAULT_LOCALE): Metadata {
  const full = absolute ? title : `${title} · ${BRAND}`;
  const here = localePath(locale, path);
  return {
    title: absolute ? { absolute: title } : title,
    description,
    // Each language's copy is its own page, and names the others (lib/i18n/routing.ts).
    alternates: { canonical: here, languages: languageAlternates(path) },
    openGraph: { type: "website", siteName: BRAND, url: here, locale: locale.replace("-", "_"), title: full, description, images: SHARE_IMAGES.openGraph },
    twitter: { card: "summary_large_image", title: full, description, images: SHARE_IMAGES.twitter },
  };
}

export function sitePageMetadata(path: SitePath, locale: Locale = DEFAULT_LOCALE): Metadata {
  const { title, description } = metaOf(path, locale);
  return pageMetadata(path, title, description, path === "/", locale);
}

export function productPageMetadata(p: Product, locale: Locale = DEFAULT_LOCALE): Metadata {
  return pageMetadata(`/products/${p.id}`, p.name, p.lead, false, locale);
}

/**
 * How each product runs, for its SoftwareApplication: the name it goes by on its own (a brand, not translated), Google's
 * category for software apps, and where it runs.
 */
const APP_FACTS: Record<ProductId, { name: string; type: "SoftwareApplication" | "WebApplication"; category: string; os: string }> = {
  desktop: { name: "NeuralGTR Desktop", type: "SoftwareApplication", category: "BusinessApplication", os: "macOS, Windows, Linux" },
  code: { name: "NeuralGTR Code", type: "SoftwareApplication", category: "DeveloperApplication", os: "macOS, Windows, Linux" },
  cli: { name: "ngtr", type: "SoftwareApplication", category: "DeveloperApplication", os: "macOS, Windows, Linux" },
  extension: { name: "NeuralGTR for Chrome", type: "SoftwareApplication", category: "BrowserApplication", os: "ChromeOS, macOS, Windows, Linux" },
  web: { name: "NeuralGTR", type: "WebApplication", category: "BusinessApplication", os: "Any" },
  phone: { name: "NeuralGTR on your phone", type: "WebApplication", category: "DeveloperApplication", os: "iOS, Android" },
  "local-anywhere": { name: "NeuralGTR Local Anywhere", type: "WebApplication", category: "BusinessApplication", os: "Any" },
};

/** Organization and WebSite, on every website page (the site layout). */
export function siteJsonLd(locale: Locale = DEFAULT_LOCALE) {
  const description = translator("common", locale)("meta.description");
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORG_ID,
        name: BRAND,
        url: url("/"),
        logo: { "@type": "ImageObject", url: url("/icon.png"), width: 512, height: 512 },
        email: CONTACT_EMAIL,
        sameAs: [...SOCIAL_LINKS.map((s) => s.url), ...(SOURCE_URL ? [SOURCE_URL] : [])],
      },
      {
        "@type": "WebSite",
        "@id": SITE_ID,
        name: BRAND,
        url: url("/"),
        description,
        inLanguage: locale,
        publisher: { "@id": ORG_ID },
      },
    ],
  };
}

/** One product as a SoftwareApplication (WebApplication for the browser app), free. */
export function productJsonLd(p: Product) {
  const facts = APP_FACTS[p.id];
  const download = p.available && p.id !== "web" && DOWNLOAD_URL ? { downloadUrl: absoluteUrl("/download") } : {};
  return {
    "@context": "https://schema.org",
    "@type": facts.type,
    name: facts.name,
    ...(p.name !== facts.name ? { alternateName: p.name } : {}),
    description: p.lead,
    url: url(`/products/${p.id}`),
    image: url("/opengraph-image.png"),
    applicationCategory: facts.category,
    operatingSystem: facts.os,
    featureList: p.points,
    isAccessibleForFree: true,
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
      ...(p.available ? { availability: "https://schema.org/InStock" } : {}),
    },
    ...download,
    ...(SOURCE_URL ? { license: AGPL_URL } : {}),
    publisher: { "@id": ORG_ID },
  };
}

/**
 * Every product as one ItemList of SoftwareApplications, for the home page: what NeuralGTR offers, said in structured
 * data rather than left for a crawler to guess from the page's prose.
 */
export function productsJsonLd(products: Product[]) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: products.map((p, i) => {
      const item: Record<string, unknown> = { ...productJsonLd(p) };
      delete item["@context"];
      return { "@type": "ListItem", position: i + 1, item };
    }),
  };
}

export function faqJsonLd(faq: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}

/** JSON for a <script> tag: `<` escaped so text in it can never close the tag. */
export const jsonLdText = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

function intro(locale: Locale) {
  const t = translator("site", locale);
  const lead = t.markup("home.runOpenModelsOn", { span: (chunks) => chunks });
  return [`# ${BRAND}`, "", `> ${translator("common", locale)("meta.description")}`, "", lead];
}

/** llms.txt (llmstxt.org): what NeuralGTR is and a link to every public page, for AI assistants and answer engines. */
export function llmsText(locale: Locale = DEFAULT_LOCALE): string {
  const { PRODUCTS } = siteContent(locale);
  const t = translator("site", locale);
  const described = new Set<string>(SITE_PATHS);
  // Every page in the sitemap but the product pages (listed below with their own lines).
  const pages = siteMap(locale)
    .filter((p) => !p.path.startsWith("/products/"))
    .map((p) => {
      const label = p.path === "/" ? BRAND : p.label;
      const about = described.has(p.path) ? `: ${metaOf(p.path as SitePath, locale).description}` : "";
      return `- [${label}](${url(p.path)})${about}`;
    });
  const products = PRODUCTS.map((p) => `- [${p.name}](${url(`/products/${p.id}`)}): ${p.line}. ${p.status}.`);
  return [
    ...intro(locale),
    "",
    "## Pages",
    "",
    ...pages,
    "",
    `## ${t("products.products")}`,
    "",
    ...products,
    "",
    "## Optional",
    "",
    `- [llms-full.txt](${url("/llms-full.txt")}): the text of every page above in one file`,
    ...(SOURCE_URL ? [`- [Source code](${SOURCE_URL}): AGPL-3.0`] : []),
    "",
  ].join("\n");
}

const cell = (m: Mark, yes: string, no: string) => (m === true ? yes : m === false ? no : m).replace(/\|/g, "\\|");

/** llms-full.txt: the website's text, page by page, as Markdown. */
export function llmsFullText(locale: Locale = DEFAULT_LOCALE): string {
  const { PRODUCTS, ROUTES, ENGINES, FEATURES, MORE, PROMISES, TEAMS, COMPARE, SWITCHING, FAQ } = siteContent(locale);
  const t = translator("site", locale);
  const page = (path: SitePath, heading: string, lead: string) => {
    const { title } = metaOf(path, locale);
    return ["", `## ${title}`, "", `Source: ${url(path)}`, "", `### ${heading}`, "", lead, ""];
  };
  const cols = [BRAND, ...RIVALS.map((r) => r.name)];
  const out = [
    ...intro(locale),
    "",
    ...page("/how-it-works", t("howItWorks.oneAppYouChoose"), t("howItWorks.neuralgtrIsTheApp2")),
    ...ROUTES.flatMap((r) => [`#### ${r.title}`, "", `${r.where}. ${r.body}`, "", `${t("howItWorks.whereYourMessagesGo")}: ${r.data}`, ""]),
    `${t("home.worksWithTheModels")}: ${[...ENGINES.map((e) => e.name), ...KEYS.map((k) => k.name)].join(", ")}.`,
    ...page("/products", t("products.oneWorkspaceWhereverYou"), t("products.theSameModelsChats")),
    ...PRODUCTS.flatMap((p) => [`#### ${p.name}: ${p.title}`, "", `Source: ${url(`/products/${p.id}`)}`, "", p.lead, "", ...p.points.map((x) => `- ${x}`), "", p.status, ""]),
    ...page("/features", t("features.everythingYouDExpect"), t("features.everyFeatureWorksWith")),
    ...[...FEATURES.map((f) => [f.title, f.body]), ...MORE].flatMap(([title, body]) => [`#### ${title}`, "", body, ""]),
    ...page("/privacy", t("privacy.privateByDefault"), t("privacy.yourChatsAreYours")),
    ...PROMISES.flatMap((p) => [`#### ${p.title}`, "", p.body, ""]),
    ...page("/teams", t("teams.runItOnYour"), t("teams.localModelsKeepCompany")),
    ...TEAMS.flatMap(([title, body]) => [`#### ${title}`, "", body, ""]),
    ...page("/compare", t("compare.localAndCloudModels"), t("compare.neuralgtrNextToThe")),
    `| | ${cols.join(" | ")} |`,
    `|---|${cols.map(() => "---").join("|")}|`,
    ...COMPARE.map((r) => `| ${r.feature} | ${r.marks.map((m) => cell(m, t("compare.yes"), t("compare.no"))).join(" | ")} |`),
    "",
    t("compare.comparedAsOfFrom", { comparedAsOf: COMPARED_AS_OF }),
    "",
    `### ${t("compare.comingFromAnotherApp")}`,
    "",
    ...SWITCHING.flatMap((s) => [`#### ${t("compare.from", { from: s.from })}`, "", s.body, ""]),
    ...page("/faq", t("faq.questionsAnswered"), ""),
    ...FAQ.flatMap((f) => [`#### ${f.q}`, "", f.a, ""]),
    ...page("/contact", t("contact.title"), t("contact.lead", { email: CONTACT_EMAIL })),
    "",
    ...SOCIAL_LINKS.map((s) => `- ${s.name}: ${s.url}`),
  ];
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
