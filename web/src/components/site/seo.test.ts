import { describe, expect, it } from "vitest";

import { GET as llmsFull } from "@/app/llms-full.txt/route";
import { GET as llms } from "@/app/llms.txt/route";
import { SITE_URL } from "@/lib/site-url";

import { siteContent } from "./content";
import { siteMap } from "./site-map";
import { CRAWLERS, faqJsonLd, jsonLdText, PRIVATE_PATHS, productJsonLd, productsJsonLd, robotsFor, SITE_PATHS, sitePageMetadata } from "./seo";

/** robots.txt as crawlers read it: the user agents of each group and its Allow / Disallow lines. */
function groups(surface: Parameters<typeof robotsFor>[0]) {
  const r = robotsFor(surface);
  const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
  return { sitemap: r.sitemap, rules: (Array.isArray(r.rules) ? r.rules : [r.rules]).map((g) => ({ agents: list(g.userAgent), allow: list(g.allow), disallow: list(g.disallow) })) };
}

/** Google's robots.txt matching: the longest matching rule wins, Allow on a tie; `$` anchors the end. */
function allowed(rules: { allow: string[]; disallow: string[] }, path: string) {
  const match = (rule: string) => (rule.endsWith("$") ? path === rule.slice(0, -1) : path.startsWith(rule));
  const best = (rs: string[]) => Math.max(-1, ...rs.filter(match).map((r) => r.length));
  return best(rules.allow) >= best(rules.disallow);
}

describe("robots.txt", () => {
  it("lets every crawler, AI ones included, read the website but not the app or signed-in pages", () => {
    const { rules, sitemap } = groups("app");
    expect(sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    for (const bot of ["*", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Applebot-Extended", "CCBot", "Bytespider", "Amazonbot", "meta-externalagent"]) {
      const group = rules.find((g) => g.agents.includes(bot));
      expect(group, bot).toBeDefined();
      for (const page of [...SITE_PATHS, "/products/desktop", "/llms.txt", "/llms-full.txt", "/apple-icon.png", "/opengraph-image.png"]) expect(allowed(group!, page), `${bot} ${page}`).toBe(true);
      for (const p of PRIVATE_PATHS) {
        expect(allowed(group!, p), `${bot} ${p}`).toBe(false);
        expect(allowed(group!, `${p}/x`), `${bot} ${p}/x`).toBe(false);
      }
    }
    expect(new Set(CRAWLERS).size).toBe(CRAWLERS.length);
  });

  it("keeps every crawler off the admin console's host", () => {
    const { rules, sitemap } = groups("admin");
    expect(sitemap).toBeUndefined();
    expect(rules).toEqual([{ agents: ["*"], allow: [], disallow: ["/"] }]);
  });
});

describe("llms.txt", () => {
  it("summarizes NeuralGTR and links every public page and product", async () => {
    const res = llms();
    expect(res.headers.get("Content-Type")).toMatch(/^text\/plain/);
    const text = await res.text();
    expect(text).toMatch(/^# NeuralGTR\n\n> .+/);
    for (const { path } of siteMap()) expect(text).toContain(`](${SITE_URL}${path})`);
    for (const p of siteContent().PRODUCTS) expect(text).toContain(`](${SITE_URL}/products/${p.id})`);
    expect(text).toContain(`${SITE_URL}/llms-full.txt`);
    expect(text).not.toMatch(/<\/?span>|\bGTR\b|undefined/);
  });

  it("holds the text of every page in the full file", async () => {
    const text = await llmsFull().text();
    const { PRODUCTS, FAQ, PROMISES, FEATURES, COMPARE } = siteContent();
    for (const s of [...PRODUCTS.flatMap((p) => [p.lead, ...p.points]), ...FAQ.flatMap((f) => [f.q, f.a]), ...PROMISES.map((p) => p.body), ...FEATURES.map((f) => f.body), ...COMPARE.map((c) => c.feature)]) {
      expect(text).toContain(s);
    }
    expect(text).not.toMatch(/<\/?span>|\bGTR\b|undefined|\[object/);
  });
});

describe("page metadata and structured data", () => {
  it("gives each website page its own title, description and canonical address", () => {
    const seen = new Set<string>();
    for (const path of SITE_PATHS) {
      const m = sitePageMetadata(path);
      const title = typeof m.title === "string" ? m.title : (m.title as { absolute: string }).absolute;
      expect(title, path).not.toContain("· NeuralGTR · NeuralGTR");
      expect(m.description?.length, path).toBeGreaterThan(50);
      expect(m.alternates?.canonical).toBe(path);
      seen.add(`${title}|${m.description}`);
    }
    expect(seen.size).toBe(SITE_PATHS.length);
  });

  it("describes each product as a free app, and the FAQ as questions with answers", () => {
    for (const p of siteContent().PRODUCTS) {
      const ld = productJsonLd(p);
      expect(ld["@type"]).toMatch(/^(Software|Web)Application$/);
      expect(ld.offers).toMatchObject({ price: "0", priceCurrency: "USD" });
      expect(ld.operatingSystem).toBeTruthy();
      expect(ld.url).toBe(`${SITE_URL}/products/${p.id}`);
    }
    const list = productsJsonLd(siteContent().PRODUCTS);
    expect(list.itemListElement).toHaveLength(siteContent().PRODUCTS.length);
    expect(list.itemListElement[0]).toMatchObject({ "@type": "ListItem", position: 1, item: { offers: { price: "0" } } });
    expect(list.itemListElement[0].item).not.toHaveProperty("@context");
    const faq = faqJsonLd(siteContent().FAQ);
    expect(faq.mainEntity[0]).toMatchObject({ "@type": "Question", acceptedAnswer: { "@type": "Answer" } });
  });

  it("can't close its script tag", () => {
    expect(jsonLdText({ a: "</script><script>alert(1)</script>" })).not.toContain("<");
  });
});
