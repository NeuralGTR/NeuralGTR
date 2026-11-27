/**
 * The agent browser's developer tools (docs/product/desktop.md#developer-tools-in-the-agent-browser), the pure part:
 * the network log, CPU profile and heap snapshot summaries, and the page audit's checks and scores. browser.ts collects
 * the raw data through the Chrome DevTools Protocol (`webContents.debugger`) and in the page; this file turns it into
 * the short text the model reads.
 */

/** One request the page made, as the network log keeps it. */
export interface NetEntry {
  id: string;
  method: string;
  url: string;
  type: string;
  started: number;
  status?: number;
  statusText?: string;
  mime?: string;
  /** Bytes over the wire (encoded), when the load finished. */
  bytes?: number;
  ms?: number;
  failed?: string;
  fromCache?: boolean;
  requestHeaders: Record<string, string>;
  responseHeaders?: Record<string, string>;
  /** The request's body (a form or JSON post), cut. */
  postData?: string;
}

/** Requests kept per page; the oldest go first. */
export const MAX_NET_ENTRIES = 500;
/** How much of a response or request body the model gets. */
export const BODY_CHARS = 20_000;

/** Headers whose values are secrets (sign-in cookies, tokens): shown as "(hidden)", in the request and the response. */
const SECRET_HEADERS = /^(cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;

export function redactHeaders(h: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h ?? {})) out[k] = SECRET_HEADERS.test(k) ? "(hidden)" : String(v).slice(0, 2000);
  return out;
}

/** The network log, one line per request, newest last; `filter` keeps URLs containing it, `failed` only failures and 4xx/5xx. */
export function networkList(entries: readonly NetEntry[], o: { filter?: string; failed?: boolean; limit?: number } = {}): string {
  const want = o.filter?.toLowerCase();
  const shown = entries.filter((e) => (!want || e.url.toLowerCase().includes(want)) && (!o.failed || !!e.failed || (e.status ?? 0) >= 400));
  if (!shown.length) return entries.length ? "No requests match." : "No requests yet. Open or reload a page to record its requests.";
  const last = shown.slice(-Math.min(200, Math.max(1, o.limit ?? 100)));
  const lines = last.map((e) => {
    const status = e.failed ? `FAILED (${e.failed})` : e.status === undefined ? "pending" : `${e.status}${e.fromCache ? " (cache)" : ""}`;
    const size = e.bytes === undefined ? "" : ` ${kb(e.bytes)}`;
    const time = e.ms === undefined ? "" : ` ${Math.round(e.ms)} ms`;
    return `[${e.id}] ${e.method} ${e.url.slice(0, 300)} → ${status} ${e.type}${size}${time}`;
  });
  const more = shown.length > last.length ? `(${shown.length - last.length} older not shown)\n` : "";
  return `${more}${lines.join("\n")}\n\nAsk for one by id (browser_network with id) for its headers and body.`;
}

/** One request in full: headers (secrets hidden) and the body the caller fetched. */
export function networkDetail(e: NetEntry, body: { text: string; base64?: boolean } | null): string {
  const head = (h: Record<string, string> | undefined) => Object.entries(h ?? {}).map(([k, v]) => `  ${k}: ${v}`).join("\n") || "  (none)";
  const status = e.failed ? `FAILED: ${e.failed}` : e.status === undefined ? "pending" : `${e.status} ${e.statusText ?? ""}`.trim();
  const parts = [
    `${e.method} ${e.url}`,
    `Status: ${status}${e.mime ? ` · ${e.mime}` : ""}${e.bytes !== undefined ? ` · ${kb(e.bytes)}` : ""}${e.ms !== undefined ? ` · ${Math.round(e.ms)} ms` : ""}`,
    `Request headers:\n${head(e.requestHeaders)}`,
  ];
  if (e.postData) parts.push(`Request body:\n${e.postData.slice(0, BODY_CHARS)}`);
  if (e.responseHeaders) parts.push(`Response headers:\n${head(e.responseHeaders)}`);
  if (body) parts.push(body.base64 ? `Response body: binary (${kb(Math.floor((body.text.length * 3) / 4))}), not shown.` : `Response body:\n${cut(body.text, BODY_CHARS)}`);
  else if (!e.failed) parts.push("Response body: not available (still loading, a redirect, or no longer kept by the page).");
  return parts.join("\n\n");
}

const kb = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} more characters)` : s);

/** The CPU profile the DevTools Protocol's Profiler returns. */
export interface CpuProfile {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number; columnNumber?: number }; hitCount?: number }[];
  samples?: number[];
  timeDeltas?: number[];
  startTime: number;
  endTime: number;
}

const SPECIAL = new Set(["(idle)", "(program)", "(garbage collector)", "(root)"]);

/** The functions that took the most time themselves (self time), and how the time split between work, idle and GC. */
export function profileSummary(p: CpuProfile, top = 15): string {
  const total = Math.max(0, (p.endTime - p.startTime) / 1000);
  const byNode = new Map(p.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  const special = new Map<string, number>();
  const samples = p.samples ?? [];
  const deltas = p.timeDeltas ?? [];
  for (let i = 0; i < samples.length; i++) {
    const n = byNode.get(samples[i]);
    if (!n) continue;
    // A sample's time is the gap to the next one (the last sample has none).
    const ms = Math.max(0, (deltas[i + 1] ?? 0) / 1000);
    const name = n.callFrame.functionName || "(anonymous)";
    if (SPECIAL.has(name)) {
      special.set(name, (special.get(name) ?? 0) + ms);
      continue;
    }
    const where = n.callFrame.url ? ` ${shortUrl(n.callFrame.url)}:${n.callFrame.lineNumber + 1}` : "";
    const key = `${name}${where}`;
    self.set(key, (self.get(key) ?? 0) + ms);
  }
  const busy = [...self.values()].reduce((a, b) => a + b, 0);
  const rows = [...self].sort((a, b) => b[1] - a[1]).slice(0, top);
  const ms = (n: number) => `${n.toFixed(1)} ms`;
  const split = [`scripts ${ms(busy)}`, ...[...special].filter(([k]) => k !== "(root)").map(([k, v]) => `${k.slice(1, -1)} ${ms(v)}`)].join(", ");
  return [
    `CPU profile: ${ms(total)} recorded (${split}).`,
    rows.length ? `Most time in (self time):\n${rows.map(([k, v]) => `  ${ms(v).padStart(10)}  ${k}`).join("\n")}` : "No script ran while recording.",
  ].join("\n");
}

const shortUrl = (u: string) => {
  try {
    const x = new URL(u);
    return x.pathname.split("/").slice(-2).join("/") || x.host;
  } catch {
    return u.slice(-60);
  }
};

/** A V8 heap snapshot (`HeapProfiler.takeHeapSnapshot`), as parsed JSON. */
export interface HeapSnapshot {
  snapshot: { meta: { node_fields: string[]; node_types: unknown[] }; node_count?: number };
  nodes: number[];
  strings: string[];
}

/** Memory by constructor (self size and count), the largest first, and the detached DOM nodes that hint at a leak. */
export function heapSummary(h: HeapSnapshot, top = 20): string {
  const f = h.snapshot.meta.node_fields;
  const width = f.length;
  const typeAt = f.indexOf("type");
  const nameAt = f.indexOf("name");
  const sizeAt = f.indexOf("self_size");
  const detachedAt = f.indexOf("detachedness");
  const types = (h.snapshot.meta.node_types[typeAt] as string[] | undefined) ?? [];
  if (typeAt < 0 || nameAt < 0 || sizeAt < 0 || !width) return "The heap snapshot couldn't be read.";
  const groups = new Map<string, { size: number; count: number }>();
  let total = 0;
  let detached = 0;
  for (let i = 0; i + width <= h.nodes.length; i += width) {
    const type = types[h.nodes[i + typeAt]] ?? "?";
    const size = h.nodes[i + sizeAt];
    total += size;
    // V8's detachedness: 2 is a DOM node no longer in the document but still held by script.
    if (detachedAt >= 0 && h.nodes[i + detachedAt] === 2) detached++;
    const raw = type === "object" || type === "native" ? h.strings[h.nodes[i + nameAt]] || "(anonymous)" : `(${type})`;
    // The engine's own bookkeeping ("system / Map", blink:: and v8:: objects, shapes, compiled code) isn't the page's to fix: one line for it all.
    const name = raw.startsWith("system / ") || raw.startsWith("blink::") || raw.startsWith("v8::") || type === "hidden" || type === "code" || raw === "(object shape)" ? "(engine internals)" : raw;
    const g = groups.get(name) ?? { size: 0, count: 0 };
    g.size += size;
    g.count++;
    groups.set(name, g);
  }
  const rows = [...groups].sort((a, b) => b[1].size - a[1].size).slice(0, top);
  return [
    `Heap: ${kb(total)} in ${(h.nodes.length / width).toLocaleString("en-US")} objects.`,
    `Largest by constructor (self size, count):\n${rows.map(([k, g]) => `  ${kb(g.size).padStart(10)}  ${g.count.toLocaleString("en-US").padStart(8)}  ${k.slice(0, 120)}`).join("\n")}`,
    detached ? `Detached DOM nodes: ${detached.toLocaleString("en-US")} (removed from the page but still referenced by script: a likely leak).` : "Detached DOM nodes: none.",
  ].join("\n");
}

/** What the audit script reads in the page (AUDIT_SCRIPT). */
export interface PageFacts {
  url: string;
  doctype: boolean;
  lang: string;
  title: string;
  description: string;
  viewport: string;
  images: { src: string; alt: string | null; width: number; height: number; naturalWidth: number; naturalHeight: number; lazy: boolean; sized: boolean }[];
  unlabeledFields: string[];
  unnamedButtons: string[];
  unnamedLinks: string[];
  headings: number[];
  duplicateIds: string[];
  blockingScripts: string[];
  lowContrast: { text: string; ratio: number }[];
  smallTapTargets: number;
  timing: { ttfb?: number; domContentLoaded?: number; load?: number; fcp?: number; lcp?: number; cls?: number; longTasks?: number; blocking?: number };
  domNodes: number;
}

export type AuditCategory = "performance" | "accessibility" | "best-practices" | "seo";
export const AUDIT_CATEGORIES: readonly AuditCategory[] = ["performance", "accessibility", "best-practices", "seo"];

interface Check {
  category: AuditCategory;
  title: string;
  /** How much it counts in its category. */
  weight: number;
  /** null: passed; otherwise what's wrong (with examples). */
  problem: string | null;
}

const examples = (xs: readonly string[], n = 5) => xs.slice(0, n).map((x) => `    - ${x.slice(0, 160)}`).join("\n") + (xs.length > n ? `\n    - … and ${xs.length - n} more` : "");

/**
 * The page audit, in the spirit of Lighthouse (performance, accessibility, best practices, SEO), from what the page,
 * its network log and console show. Each category scores 0–100 from the share of its checks (by weight) that pass.
 */
export function auditChecks(page: PageFacts, net: readonly NetEntry[], consoleErrors: readonly string[]): Check[] {
  const t = page.timing;
  const done = net.filter((e) => !e.failed && e.bytes !== undefined);
  const weight = done.reduce((a, e) => a + (e.bytes ?? 0), 0);
  const textual = /^(text\/|application\/(javascript|json|xml)|image\/svg)/;
  const uncompressed = done.filter((e) => (e.bytes ?? 0) > 2048 && textual.test(e.mime ?? "") && !e.responseHeaders?.["content-encoding"] && !e.responseHeaders?.["Content-Encoding"] && !e.fromCache);
  const oversized = page.images.filter((i) => i.naturalWidth > 0 && i.width > 0 && i.naturalWidth > i.width * 2.5 && i.naturalWidth * i.naturalHeight > 250_000);
  const unsized = page.images.filter((i) => !i.sized);
  const failed = net.filter((e) => e.failed || (e.status ?? 0) >= 400);
  const insecure = page.url.startsWith("https:") ? net.filter((e) => e.url.startsWith("http:")) : [];
  const ms = (v: number | undefined) => (v === undefined ? "?" : `${Math.round(v)} ms`);
  const headingJumps = page.headings.filter((h, i) => i > 0 && h > page.headings[i - 1] + 1).length;
  return [
    // Performance: thresholds are the "good" ends of the web's usual targets.
    { category: "performance", title: "First contentful paint under 1.8 s", weight: 3, problem: t.fcp !== undefined && t.fcp > 1800 ? `First paint with content took ${ms(t.fcp)}.` : null },
    { category: "performance", title: "Largest contentful paint under 2.5 s", weight: 5, problem: t.lcp !== undefined && t.lcp > 2500 ? `The largest element drew at ${ms(t.lcp)}.` : null },
    { category: "performance", title: "Layout shift under 0.1", weight: 4, problem: t.cls !== undefined && t.cls > 0.1 ? `Cumulative layout shift is ${t.cls.toFixed(3)}: content moves while the page loads.` : null },
    { category: "performance", title: "Little main-thread blocking", weight: 5, problem: (t.blocking ?? 0) > 200 ? `${t.longTasks} long tasks blocked the main thread for ${ms(t.blocking)} (over 50 ms each).` : null },
    { category: "performance", title: "Server answers quickly", weight: 2, problem: t.ttfb !== undefined && t.ttfb > 800 ? `The first byte came after ${ms(t.ttfb)}.` : null },
    { category: "performance", title: "Page weight under 2 MB", weight: 2, problem: weight > 2 * 1024 * 1024 ? `The page loaded ${kb(weight)} in ${done.length} requests.` : null },
    { category: "performance", title: "No render-blocking scripts", weight: 2, problem: page.blockingScripts.length ? `Scripts in <head> without async, defer or type=module:\n${examples(page.blockingScripts)}` : null },
    { category: "performance", title: "Text responses compressed", weight: 1, problem: uncompressed.length ? `Sent without gzip or brotli:\n${examples(uncompressed.map((e) => `${e.url} (${kb(e.bytes ?? 0)})`))}` : null },
    { category: "performance", title: "Images sized for how they show", weight: 1, problem: oversized.length ? `Images much larger than they display:\n${examples(oversized.map((i) => `${i.src} (${i.naturalWidth}×${i.naturalHeight} shown at ${i.width}×${i.height})`))}` : null },
    { category: "performance", title: "DOM under 1,500 nodes", weight: 1, problem: page.domNodes > 1500 ? `The page has ${page.domNodes.toLocaleString("en-US")} elements.` : null },
    // Accessibility.
    { category: "accessibility", title: "Images have alt text", weight: 5, problem: page.images.some((i) => i.alt === null) ? `Images without an alt attribute (use alt="" for decoration):\n${examples(page.images.filter((i) => i.alt === null).map((i) => i.src))}` : null },
    { category: "accessibility", title: "Form fields have labels", weight: 5, problem: page.unlabeledFields.length ? `Fields without a label or aria-label:\n${examples(page.unlabeledFields)}` : null },
    { category: "accessibility", title: "Buttons have names", weight: 5, problem: page.unnamedButtons.length ? `Buttons with no text or aria-label:\n${examples(page.unnamedButtons)}` : null },
    { category: "accessibility", title: "Links have names", weight: 3, problem: page.unnamedLinks.length ? `Links with no text or aria-label:\n${examples(page.unnamedLinks)}` : null },
    { category: "accessibility", title: "Text contrast at least 4.5:1", weight: 4, problem: page.lowContrast.length ? `Text hard to read against its background:\n${examples(page.lowContrast.map((c) => `"${c.text}" (${c.ratio.toFixed(2)}:1)`))}` : null },
    { category: "accessibility", title: "The page has a language", weight: 2, problem: page.lang ? null : "<html> has no lang attribute, so screen readers guess the language." },
    { category: "accessibility", title: "Headings in order", weight: 1, problem: headingJumps ? `Heading levels skip ${headingJumps} time(s) (e.g. h1 then h3).` : null },
    { category: "accessibility", title: "IDs are unique", weight: 1, problem: page.duplicateIds.length ? `IDs used more than once:\n${examples(page.duplicateIds)}` : null },
    { category: "accessibility", title: "Tap targets big enough", weight: 1, problem: page.smallTapTargets ? `${page.smallTapTargets} buttons or links are smaller than 24×24 px.` : null },
    // Best practices.
    { category: "best-practices", title: "No console errors", weight: 4, problem: consoleErrors.length ? `Errors in the console:\n${examples(consoleErrors)}` : null },
    { category: "best-practices", title: "No failed requests", weight: 3, problem: failed.length ? `Requests that failed:\n${examples(failed.map((e) => `${e.method} ${e.url} → ${e.failed ?? e.status}`))}` : null },
    { category: "best-practices", title: "No insecure requests on an HTTPS page", weight: 2, problem: insecure.length ? `Loaded over plain HTTP:\n${examples(insecure.map((e) => e.url))}` : null },
    { category: "best-practices", title: "Has a doctype", weight: 1, problem: page.doctype ? null : "No <!doctype html>: the browser draws in quirks mode." },
    { category: "best-practices", title: "Images have width and height", weight: 1, problem: unsized.length ? `Images without set dimensions (they shift the layout as they load):\n${examples(unsized.map((i) => i.src))}` : null },
    // SEO.
    { category: "seo", title: "Has a title", weight: 3, problem: page.title.trim() ? null : "The page has no <title>." },
    { category: "seo", title: "Has a meta description", weight: 2, problem: page.description.trim() ? null : 'No <meta name="description">.' },
    { category: "seo", title: "Has a mobile viewport", weight: 3, problem: /width\s*=\s*device-width/i.test(page.viewport) ? null : 'No <meta name="viewport" content="width=device-width, initial-scale=1">.' },
    { category: "seo", title: "Pages answer without errors", weight: 2, problem: (net.find((e) => e.type === "Document")?.status ?? 200) >= 400 ? "The page itself answered with an error status." : null },
  ];
}

export function auditScores(checks: readonly Check[]): Record<AuditCategory, number> {
  const out = {} as Record<AuditCategory, number>;
  for (const c of AUDIT_CATEGORIES) {
    const mine = checks.filter((x) => x.category === c);
    const all = mine.reduce((a, x) => a + x.weight, 0);
    const ok = mine.filter((x) => !x.problem).reduce((a, x) => a + x.weight, 0);
    out[c] = all ? Math.round((ok / all) * 100) : 100;
  }
  return out;
}

/** The audit as the model reads it: scores, then each failed check with examples, for the categories asked. */
export function auditReport(page: PageFacts, net: readonly NetEntry[], consoleErrors: readonly string[], only?: readonly AuditCategory[]): string {
  const cats = only?.length ? only : AUDIT_CATEGORIES;
  const checks = auditChecks(page, net, consoleErrors).filter((c) => cats.includes(c.category));
  const scores = auditScores(checks);
  const t = page.timing;
  const fmt = (v: number | undefined) => (v === undefined ? "?" : `${Math.round(v)} ms`);
  const lines = [
    `Audit of ${page.url}`,
    cats.map((c) => `${c}: ${scores[c]}/100`).join(" · "),
    `Timing: first byte ${fmt(t.ttfb)}, first paint ${fmt(t.fcp)}, largest paint ${fmt(t.lcp)}, DOM ready ${fmt(t.domContentLoaded)}, load ${fmt(t.load)}, layout shift ${t.cls?.toFixed(3) ?? "?"}`,
  ];
  for (const c of cats) {
    const failed = checks.filter((x) => x.category === c && x.problem);
    if (failed.length) lines.push(`\n${c}:\n${failed.map((x) => `  ✗ ${x.title}\n    ${x.problem!.replace(/\n/g, "\n    ")}`).join("\n")}`);
  }
  return lines.join("\n");
}

/** Which categories an audit call asked for: known names only; none (or none known) means all. */
export function auditCategories(raw: unknown): AuditCategory[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  return list.map((x) => String(x).trim().toLowerCase().replace(/[\s_]+/g, "-")).filter((x): x is AuditCategory => (AUDIT_CATEGORIES as readonly string[]).includes(x));
}

/**
 * Runs in the page (an isolated world): what the audit checks, as JSON. Web-vitals come from buffered performance
 * entries, so the page should have loaded with the observers' buffer (paint, largest-contentful-paint, layout-shift,
 * longtask are all buffered by the browser).
 */
export const AUDIT_SCRIPT = `(() => {
  const short = (el) => { const id = el.id ? "#" + el.id : ""; const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".") : ""; return el.tagName.toLowerCase() + id + cls; };
  const named = (el) => !!((el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title") || el.innerText || "").trim() || el.querySelector("img[alt]:not([alt=''])"));
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const images = [...document.images].slice(0, 300).map((i) => ({ src: (i.currentSrc || i.src || "").slice(0, 300), alt: i.getAttribute("alt"), width: i.clientWidth, height: i.clientHeight, naturalWidth: i.naturalWidth, naturalHeight: i.naturalHeight, lazy: i.loading === "lazy", sized: i.hasAttribute("width") && i.hasAttribute("height") || !!(i.style.width && i.style.height) || getComputedStyle(i).aspectRatio !== "auto" }));
  const fields = [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]), select, textarea")].filter(visible);
  const unlabeledFields = fields.filter((f) => !(f.labels && f.labels.length) && !f.getAttribute("aria-label") && !f.getAttribute("aria-labelledby") && !f.getAttribute("title")).map(short).slice(0, 50);
  const unnamedButtons = [...document.querySelectorAll("button, [role=button]")].filter(visible).filter((b) => !named(b)).map(short).slice(0, 50);
  const unnamedLinks = [...document.querySelectorAll("a[href]")].filter(visible).filter((a) => !named(a)).map((a) => a.getAttribute("href")).slice(0, 50);
  const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => Number(h.tagName[1]));
  const seen = new Map(); for (const el of document.querySelectorAll("[id]")) seen.set(el.id, (seen.get(el.id) || 0) + 1);
  const duplicateIds = [...seen].filter(([, n]) => n > 1).map(([id]) => id).slice(0, 50);
  const blockingScripts = [...document.head.querySelectorAll("script[src]")].filter((s) => !s.async && !s.defer && s.type !== "module").map((s) => s.src).slice(0, 20);
  const rgb = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage !== "none") return null; const c = rgb(s.backgroundColor); if (c && c.a > 0.9) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  const lowContrast = []; let checked = 0;
  for (const el of document.body ? document.body.querySelectorAll("*") : []) {
    if (checked > 400 || lowContrast.length >= 30) break;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (!own || !visible(el)) continue;
    checked++;
    const s = getComputedStyle(el); const fg = rgb(s.color); const bg = bgOf(el);
    if (!fg || !bg || fg.a < 0.5) continue;
    const a = lum(fg), b = lum(bg); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) lowContrast.push({ text: el.innerText.trim().slice(0, 60), ratio: Math.round(ratio * 100) / 100 });
  }
  const smallTapTargets = [...document.querySelectorAll("a[href], button, [role=button], input[type=checkbox], input[type=radio]")].filter(visible).filter((el) => { const r = el.getBoundingClientRect(); return r.width < 24 || r.height < 24; }).length;
  const entries = (type) => { try { return performance.getEntriesByType(type); } catch { return []; } };
  const nav = entries("navigation")[0];
  const paint = entries("paint").find((e) => e.name === "first-contentful-paint");
  const timing = { ttfb: nav ? nav.responseStart : undefined, domContentLoaded: nav ? nav.domContentLoadedEventEnd : undefined, load: nav && nav.loadEventEnd ? nav.loadEventEnd : undefined, fcp: paint ? paint.startTime : undefined };
  const meta = (n) => (document.querySelector('meta[name="' + n + '"]') || {}).content || "";
  return new Promise((resolve) => {
    let lcp, cls = 0, longTasks = 0, blocking = 0;
    const kinds = ["largest-contentful-paint", "layout-shift", "longtask"];
    const obs = [];
    for (const type of kinds) { try { const o = new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (type === "largest-contentful-paint") lcp = e.startTime; else if (type === "layout-shift") { if (!e.hadRecentInput) cls += e.value; } else { longTasks++; blocking += Math.max(0, e.duration - 50); } } }); o.observe({ type, buffered: true }); obs.push(o); } catch {} }
    setTimeout(() => { for (const o of obs) o.disconnect(); resolve(JSON.stringify({ url: location.href, doctype: !!document.doctype, lang: document.documentElement.lang || "", title: document.title || "", description: meta("description"), viewport: meta("viewport"), images, unlabeledFields, unnamedButtons, unnamedLinks, headings, duplicateIds, blockingScripts, lowContrast, smallTapTargets, timing: { ...timing, lcp, cls, longTasks, blocking }, domNodes: document.getElementsByTagName("*").length })); }, 250);
  });
})()`;
