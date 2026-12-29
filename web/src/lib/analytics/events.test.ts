import { describe, expect, it } from "vitest";

import { choiceDomain, choiceOff } from "./consent";
import { areaOf, cleanPath, cleanReferrer, deviceOf, isBot, parseBeacon, parseUserAgent } from "./events";

describe("analytics paths keep no secrets", () => {
  it("drops the query and fragment and replaces ids and tokens", () => {
    expect(cleanPath("/app?q=my+secret#x")).toBe("/app");
    expect(cleanPath("/share/Ab3dEfGh")).toBe("/share/:id");
    expect(cleanPath("/share/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ")).toBe("/share/:id");
    expect(cleanPath("/admin/users/usr_mxbtutg88cd89e971aa0f731")).toBe("/admin/users/:id");
    expect(cleanPath("/x/6f1c2a3b-1d2e-4f50-9a8b-7c6d5e4f3a2b")).toBe("/x/:id");
    // Page slugs are words, not ids.
    expect(cleanPath("/docs/install-on-windows-11")).toBe("/docs/install-on-windows-11");
    expect(cleanPath("/changelog/v0.1.0")).toBe("/changelog/v0.1.0");
    expect(cleanPath("/local-models/")).toBe("/local-models");
    expect(cleanPath("https://evil.io/")).toBeNull();
    expect(cleanPath(42)).toBeNull();
  });

  it("keeps only another site's host and path from a referrer", () => {
    expect(cleanReferrer("https://www.google.com/search?q=neuralgtr+private", "neuralgtr.com")).toEqual({ host: "google.com", url: "google.com/search" });
    expect(cleanReferrer("https://neuralgtr.com/faq", "neuralgtr.com")).toEqual({ host: "", url: "" });
    expect(cleanReferrer("android-app://com.slack", "neuralgtr.com")).toEqual({ host: "", url: "" });
    expect(cleanReferrer("", "neuralgtr.com")).toEqual({ host: "", url: "" });
  });
});

describe("beacons", () => {
  it("takes a pageview with its campaign", () => {
    const b = parseBeacon({ k: "pageview", p: "/features", r: "https://news.ycombinator.com/", u: { source: "HN", campaign: "launch", bogus: "x" }, w: 1440, l: "en-US" });
    expect(b).toMatchObject({ kind: "pageview", path: "/features", utm: { source: "hn", campaign: "launch" }, width: 1440, language: "en-US" });
    expect(b?.utm).not.toHaveProperty("bogus");
  });

  it("takes app events only from the list, with listed property values", () => {
    expect(parseBeacon({ k: "event", p: "/app", n: "chat_started", o: { provider: "local" } })?.props).toEqual({ provider: "local" });
    // Free text can't ride along in a property, an unknown property, or an unknown event.
    expect(parseBeacon({ k: "event", p: "/app", n: "chat_started", o: { provider: "my prompt about my divorce" } })).toBeNull();
    expect(parseBeacon({ k: "event", p: "/app", n: "chat_started", o: { text: "hello" } })).toBeNull();
    expect(parseBeacon({ k: "event", p: "/app", n: "message_text", o: {} })).toBeNull();
    expect(parseBeacon({ k: "event", p: "/app", n: "toString" })).toBeNull();
  });

  it("takes known web vitals and sane leave times", () => {
    expect(parseBeacon({ k: "vital", p: "/", n: "LCP", v: 1234.5 })).toMatchObject({ name: "LCP", value: 1234.5 });
    expect(parseBeacon({ k: "vital", p: "/", n: "FID", v: 10 })).toBeNull();
    expect(parseBeacon({ k: "leave", p: "/", v: 5000 })?.value).toBe(5000);
    expect(parseBeacon({ k: "leave", p: "/", v: -1 })).toBeNull();
    expect(parseBeacon({ k: "click", p: "/" })).toBeNull();
  });
});

describe("who and where", () => {
  it("names the area, device, browser and system", () => {
    expect(areaOf("/app/code", false)).toBe("app");
    expect(areaOf("/apple", false)).toBe("site");
    expect(areaOf("/local-models", true)).toBe("docs");
    expect(deviceOf(390, "")).toBe("mobile");
    expect(deviceOf(0, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148")).toBe("mobile");
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    expect(parseUserAgent(mac)).toEqual({ browser: "Safari", os: "macOS" });
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0")).toEqual({ browser: "Edge", os: "Windows" });
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBot(mac)).toBe(false);
  });

  it("shares the choice across the site's own hosts only", () => {
    expect(choiceDomain("docs.neuralgtr.com", "neuralgtr.com")).toBe("neuralgtr.com");
    expect(choiceDomain("neuralgtr.com:443", "neuralgtr.com")).toBe("neuralgtr.com");
    expect(choiceDomain("evilneuralgtr.com", "neuralgtr.com")).toBeNull();
    expect(choiceDomain("localhost:3000", "neuralgtr.com")).toBeNull();
    expect(choiceOff("a=1; ngtr_analytics=off")).toBe(true);
    expect(choiceOff("ngtr_analytics=")).toBe(false);
  });
});
