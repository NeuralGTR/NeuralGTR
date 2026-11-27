import { describe, expect, it } from "vitest";

import {
  auditCategories,
  auditChecks,
  auditReport,
  auditScores,
  heapSummary,
  networkDetail,
  networkList,
  profileSummary,
  redactHeaders,
  type NetEntry,
  type PageFacts,
} from "./browser-devtools.js";

const entry = (id: number, over: Partial<NetEntry> = {}): NetEntry => ({
  id: String(id),
  method: "GET",
  url: `http://localhost:3000/api/${id}`,
  type: "Fetch",
  started: 0,
  status: 200,
  mime: "application/json",
  bytes: 512,
  ms: 12,
  requestHeaders: {},
  responseHeaders: { "content-encoding": "gzip" },
  ...over,
});

const goodPage: PageFacts = {
  url: "http://localhost:3000/",
  doctype: true,
  lang: "en",
  title: "Shop",
  description: "A shop",
  viewport: "width=device-width, initial-scale=1",
  images: [{ src: "/a.png", alt: "A", width: 100, height: 100, naturalWidth: 200, naturalHeight: 200, lazy: false, sized: true }],
  unlabeledFields: [],
  unnamedButtons: [],
  unnamedLinks: [],
  headings: [1, 2, 3, 2],
  duplicateIds: [],
  blockingScripts: [],
  lowContrast: [],
  smallTapTargets: 0,
  timing: { ttfb: 50, fcp: 400, lcp: 900, cls: 0.01, longTasks: 0, blocking: 0 },
  domNodes: 300,
};

describe("network log", () => {
  it("hides secret headers in requests and responses, keeps the rest", () => {
    expect(redactHeaders({ Cookie: "sid=1", "set-cookie": "a", Authorization: "Bearer x", "X-Api-Key": "k", Accept: "*/*" })).toEqual({
      Cookie: "(hidden)",
      "set-cookie": "(hidden)",
      Authorization: "(hidden)",
      "X-Api-Key": "(hidden)",
      Accept: "*/*",
    });
  });

  it("lists requests newest last, filters by URL and by failure", () => {
    const log = [entry(1), entry(2, { url: "http://localhost:3000/img.png", type: "Image" }), entry(3, { status: 500 }), entry(4, { failed: "net::ERR_CONNECTION_REFUSED", status: undefined })];
    const all = networkList(log);
    expect(all.indexOf("[1]")).toBeLessThan(all.indexOf("[4]"));
    expect(networkList(log, { filter: "IMG" })).toContain("[2]");
    expect(networkList(log, { filter: "IMG" })).not.toContain("[1]");
    const failed = networkList(log, { failed: true });
    expect(failed).toContain("[3]");
    expect(failed).toContain("FAILED (net::ERR_CONNECTION_REFUSED)");
    expect(failed).not.toContain("[1] ");
    expect(networkList([])).toMatch(/No requests yet/);
    expect(networkList(log, { filter: "nothing" })).toBe("No requests match.");
  });

  it("shows one request with its body, cut, and binary bodies not at all", () => {
    const e = entry(7, { method: "POST", postData: '{"a":1}' });
    const d = networkDetail(e, { text: "x".repeat(25_000) });
    expect(d).toContain("POST http://localhost:3000/api/7");
    expect(d).toContain('Request body:\n{"a":1}');
    expect(d).toMatch(/5000 more characters/);
    expect(networkDetail(e, { text: "AAAA", base64: true })).toMatch(/binary/);
  });
});

describe("CPU profile", () => {
  it("adds up self time per function from the samples, apart from idle and GC", () => {
    const frame = (functionName: string, url = "", lineNumber = 0) => ({ functionName, url, lineNumber });
    const s = profileSummary({
      nodes: [
        { id: 1, callFrame: frame("(root)") },
        { id: 2, callFrame: frame("render", "http://localhost:3000/src/app.js", 9) },
        { id: 3, callFrame: frame("(idle)") },
        { id: 4, callFrame: frame("", "http://localhost:3000/src/util.js", 0) },
      ],
      samples: [2, 2, 3, 4, 2],
      // Microseconds before each sample: a sample's time is the gap to the next.
      timeDeltas: [0, 1000, 2000, 5000, 3000],
      startTime: 0,
      endTime: 20_000,
    });
    expect(s).toContain("20.0 ms recorded");
    // render: samples 0 and 1 → 1 ms + 2 ms (sample 4 is the last, so it has no time).
    expect(s).toMatch(/3\.0 ms\s+render src\/app\.js:10/);
    expect(s).toMatch(/3\.0 ms\s+\(anonymous\) src\/util\.js:1/);
    expect(s).toContain("idle 5.0 ms");
    expect(s.indexOf("render")).toBeGreaterThan(-1);
  });
});

describe("heap snapshot", () => {
  it("sums memory by constructor and counts detached DOM nodes", () => {
    const fields = ["type", "name", "id", "self_size", "edge_count", "detachedness"];
    const types = ["hidden", "array", "string", "object", "code", "closure", "regexp", "number", "native"];
    const strings = ["", "Widget", "HTMLDivElement", "hello", "system / Map"];
    // type, name, id, size, edges, detached
    const nodes = [3, 1, 1, 100, 0, 0, 3, 1, 2, 300, 0, 0, 8, 2, 3, 50, 0, 2, 8, 2, 4, 50, 0, 1, 2, 3, 5, 20, 0, 0, 3, 4, 6, 70, 0, 0, 4, 0, 7, 30, 0, 0];
    const s = heapSummary({ snapshot: { meta: { node_fields: fields, node_types: [types] } }, nodes, strings });
    expect(s).toContain("in 7 objects");
    expect(s).toMatch(/100 B\s+2\s+\(engine internals\)/);
    expect(s).toMatch(/400 B\s+2\s+Widget/);
    expect(s).toMatch(/100 B\s+2\s+HTMLDivElement/);
    expect(s).toMatch(/20 B\s+1\s+\(string\)/);
    expect(s).toContain("Detached DOM nodes: 1 ");
    expect(s.indexOf("Widget")).toBeLessThan(s.indexOf("HTMLDivElement"));
  });

  it("says when a snapshot has fields it can't read", () => {
    expect(heapSummary({ snapshot: { meta: { node_fields: ["id"], node_types: [] } }, nodes: [1], strings: [] })).toMatch(/couldn't be read/);
  });
});

describe("page audit", () => {
  it("a clean page scores 100 everywhere", () => {
    expect(auditScores(auditChecks(goodPage, [entry(1, { type: "Document", mime: "text/html" })], []))).toEqual({ performance: 100, accessibility: 100, "best-practices": 100, seo: 100 });
  });

  it.each([
    ["slow largest paint", { timing: { ...goodPage.timing, lcp: 4000 } }, [], "performance", "Largest contentful paint"],
    ["image without alt", { images: [{ ...goodPage.images[0], alt: null }] }, [], "accessibility", "Images have alt text"],
    ["low contrast", { lowContrast: [{ text: "Fine print", ratio: 2.1 }] }, [], "accessibility", "contrast"],
    ["field without label", { unlabeledFields: ["input#email"] }, [], "accessibility", "Form fields have labels"],
    ["no viewport", { viewport: "" }, [], "seo", "mobile viewport"],
    ["no title", { title: " " }, [], "seo", "Has a title"],
    ["render-blocking script", { blockingScripts: ["http://localhost:3000/big.js"] }, [], "performance", "render-blocking"],
    ["console error", {}, ["[error] boom"], "best-practices", "No console errors"],
  ] as const)("%s lowers its category and is reported", (_name, change, errors, category, title) => {
    const page = { ...goodPage, ...change } as PageFacts;
    const scores = auditScores(auditChecks(page, [], errors));
    expect(scores[category]).toBeLessThan(100);
    const report = auditReport(page, [], errors);
    expect(report.toLowerCase()).toContain(title.toLowerCase());
    expect(report).toContain("✗");
  });

  it("flags uncompressed text, failed requests and HTTP on an HTTPS page from the network log", () => {
    const net = [
      entry(1, { mime: "application/javascript", bytes: 90_000, responseHeaders: {} }),
      entry(2, { status: 404 }),
      entry(3, { url: "http://cdn.local/x.js" }),
    ];
    const checks = auditChecks({ ...goodPage, url: "https://localhost:3000/" }, net, []);
    const failed = checks.filter((c) => c.problem).map((c) => c.title);
    expect(failed).toEqual(expect.arrayContaining(["Text responses compressed", "No failed requests", "No insecure requests on an HTTPS page"]));
  });

  it("reports only the categories asked, and reads category names forgivingly", () => {
    expect(auditCategories(["SEO", "best practices", "nonsense"])).toEqual(["seo", "best-practices"]);
    expect(auditCategories("performance,accessibility")).toEqual(["performance", "accessibility"]);
    expect(auditCategories(undefined)).toEqual([]);
    const r = auditReport({ ...goodPage, title: "" }, [], [], ["seo"]);
    expect(r).toContain("seo: ");
    expect(r).not.toContain("performance: ");
  });
});
