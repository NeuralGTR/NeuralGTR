import { describe, expect, it } from "vitest";

import { needsAsk, normalCode, PAIR_CODE, refusal, siteOf } from "./policy";

const o = { apps: ["https://neuralgtr.test", "http://127.0.0.1:3000"], blocked: ["bank.test", "*.corp.test"] };

describe("refusal", () => {
  it.each([
    ["https://example.com/a", null],
    ["http://localhost:5173/", null],
    ["chrome://settings", /only uses web pages/],
    ["chrome-extension://abc/popup.html", /only uses web pages/],
    ["file:///etc/passwd", /only uses web pages/],
    ["javascript:alert(1)", /only uses web pages/],
    ["about:blank", /only uses web pages/],
    ["not a url", /isn't a web address/],
    ["https://user:pw@example.com/", /user name or password/],
    ["https://chromewebstore.google.com/detail/x", /extension store/],
    ["https://neuralgtr.test/chat", /NeuralGTR itself/],
    ["http://127.0.0.1:3000/code", /NeuralGTR itself/],
    ["http://127.0.0.1:3001/", null],
    ["https://bank.test/login", /blocked bank.test/],
    ["https://www.bank.test/", /blocked/],
    ["https://mybank.test/", null],
    ["https://a.corp.test/", /blocked/],
    ["https://corp.test/", /blocked/],
  ])("%s", (url, want) => {
    const got = refusal(url, o);
    if (want === null) expect(got).toBeNull();
    else expect(got).toMatch(want);
  });
});

describe("sites and approvals", () => {
  it("keys a site by its origin, web pages only", () => {
    expect(siteOf("https://Example.com:8443/a?b")).toBe("https://example.com:8443");
    expect(siteOf("chrome://newtab")).toBeNull();
  });
  const o = { allowed: [] as string[], askEvery: false, askNewSites: false, looking: false };
  it("acts without asking by default", () => {
    expect(needsAsk("https://a.test", o)).toBe(false);
  });
  it("asks on a new site when chosen, until the site is allowed", () => {
    expect(needsAsk("https://a.test", { ...o, askNewSites: true })).toBe(true);
    expect(needsAsk("https://a.test", { ...o, askNewSites: true, allowed: ["https://a.test"] })).toBe(false);
  });
  it("asks before every action when chosen, allowed or not", () => {
    expect(needsAsk("https://a.test", { ...o, askEvery: true, allowed: ["https://a.test"] })).toBe(true);
  });
  it("never asks before only looking at a page", () => {
    expect(needsAsk("https://a.test", { ...o, askEvery: true, askNewSites: true, looking: true })).toBe(false);
  });
  it("takes a pairing code as the app shows it", () => {
    expect(PAIR_CODE.test(normalCode(" abcd-ef23 "))).toBe(true);
    expect(PAIR_CODE.test(normalCode("ABCDEF23"))).toBe(true);
    expect(PAIR_CODE.test(normalCode("ABCD-EF2O"))).toBe(false);
    expect(PAIR_CODE.test(normalCode("ABC"))).toBe(false);
  });
});
