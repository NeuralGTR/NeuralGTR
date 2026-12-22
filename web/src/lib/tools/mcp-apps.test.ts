import { describe, expect, it } from "vitest";

import { APP_SANDBOX, MAX_APP_RESULT, UI_MIME, appDocument, appPage, appPolicy, appResult, publicOrigins, toolUi } from "./mcp-apps";

const part = (o: object = {}) => ({ uri: "ui://a/b", mimeType: UI_MIME, text: "<p>hi</p>", meta: {}, ...o });

describe("a tool's app", () => {
  it.each([
    [undefined, { model: true, app: true }],
    [{ ui: { resourceUri: "ui://a/b" } }, { uri: "ui://a/b", model: true, app: true }],
    [{ "ui/resourceUri": "ui://a/b" }, { uri: "ui://a/b", model: true, app: true }],
    [{ ui: { visibility: ["app"] } }, { model: false, app: true }],
    [{ ui: { visibility: ["model"] } }, { model: true, app: false }],
    // Not understood: no app gets to call it.
    [{ ui: { visibility: ["everyone"] } }, { model: true, app: false }],
    [{ ui: { visibility: "app" } }, { model: true, app: false }],
    [{ ui: { resourceUri: "https://a.com/x" } }, { model: true, app: true }],
  ])("%j", (meta, ui) => expect(toolUi(meta)).toEqual(ui));
});

describe("where an app may connect", () => {
  it("takes encrypted public sites", () => {
    expect(publicOrigins(["https://API.example.com/", "https://*.cdn.example.com", "https://a.co:8443", "https://a.co:8443", "wss://live.example.com"], true)).toEqual(["https://api.example.com", "https://*.cdn.example.com", "https://a.co:8443", "wss://live.example.com"]);
    expect(publicOrigins(["wss://live.example.com"], false)).toEqual([]);
  });
  it.each(["*", "https:", "http://example.com", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://printer.local", "https://router", "https://*.com", "https://a.com/path", "https://a.com; script-src *", "https://a.com https://b.com", "'self'", "data:", "blob:", "https://user@a.com", 'https://a.com"><script>', "https://a.com:99999999", "https://app.localhost", 7, null])("leaves out %s", (x) => {
    expect(publicOrigins([x], true)).toEqual([]);
  });
  it("is nowhere for anything but a list, and at most 30", () => {
    expect(publicOrigins("https://a.com", true)).toEqual([]);
    expect(publicOrigins(Array.from({ length: 60 }, (_, i) => `https://a${i}.example.com`), true)).toHaveLength(30);
  });
});

describe("an app's page", () => {
  it("is the one asked for, as text or base64", () => {
    expect(appPage("ui://a/b", [part({ uri: "ui://a/other", text: "no" }), part()]).html).toBe("<p>hi</p>");
    expect(appPage("ui://a/b", [part({ text: undefined, blob: Buffer.from("<p>é</p>").toString("base64"), mimeType: "text/html; profile=mcp-app" })]).html).toBe("<p>é</p>");
  });
  it.each([["another address", part({ uri: "ui://a/c" })], ["plain HTML", part({ mimeType: "text/html" })], ["nothing", part({ text: " " })], ["too much", part({ text: "x".repeat(3_000_001) })]])("refuses %s", (_n, p) => {
    expect(() => appPage("ui://a/b", [p])).toThrow();
  });
  it("puts our policy before anything of its own", () => {
    const doc = appDocument(appPage("ui://a/b", [part({ text: '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src *">', meta: { ui: { csp: { connectDomains: ["https://a.example.com", "http://127.0.0.1:3000"], resourceDomains: ['https://b.example.com"><script>'] } } } })]));
    expect(doc.indexOf("default-src 'none'")).toBeLessThan(doc.indexOf("default-src *"));
    expect(doc.indexOf('name="color-scheme" content="light dark"')).toBeLessThan(doc.indexOf("default-src *"));
    expect(doc).toContain("connect-src https://a.example.com;");
    expect(doc).not.toContain("127.0.0.1");
    expect(doc).not.toContain("b.example.com");
  });
  it("never names our own origin, and its frame shares nothing with the app", () => {
    expect(appPolicy({ connect: [], resource: ["https://cdn.example.com"] })).not.toMatch(/'self'|unsafe-eval|\*;/);
    expect(appPolicy({ connect: [], resource: [] })).toContain("connect-src 'none'");
    expect(APP_SANDBOX).not.toMatch(/same-origin|popups|top-navigation|modals|downloads/);
  });
});

describe("the result an app gets", () => {
  it("is the server's, without what isn't part of one", () => {
    expect(appResult({ content: [{ type: "text", text: "a" }], structuredContent: { n: 1 }, _meta: { x: 1 }, resultType: "complete" }, "a")).toEqual({ content: [{ type: "text", text: "a" }], structuredContent: { n: 1 }, _meta: { x: 1 } });
  });
  it("is the text the model got when it is too long to keep", () => {
    expect(appResult({ content: [], structuredContent: "x".repeat(MAX_APP_RESULT) }, "short")).toEqual({ content: [{ type: "text", text: "short" }] });
  });
});
