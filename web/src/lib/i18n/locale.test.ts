import { describe, expect, it } from "vitest";

import { DEFAULT_LOCALE } from "@/messages";

import { negotiateLocale, parseAcceptLanguage } from "./locale";

// Contract: a request always gets a locale we have catalogs for; the saved cookie beats the browser's languages,
// and the browser's languages are tried in their q order (docs/product/i18n.md#locales).
describe("parseAcceptLanguage", () => {
  it("orders tags by weight and keeps the header's order for equal weights", () => {
    expect(parseAcceptLanguage("fr-CH, fr;q=0.9, en;q=0.8, de;q=0.9, *;q=0.5")).toEqual(["fr-CH", "fr", "de", "en"]);
  });

  it("drops q=0, wildcards and broken weights", () => {
    expect(parseAcceptLanguage("en;q=0, *, de;q=abc, pt-BR")).toEqual(["pt-BR"]);
    expect(parseAcceptLanguage("")).toEqual([]);
    expect(parseAcceptLanguage(null)).toEqual([]);
  });
});

describe("negotiateLocale", () => {
  it("matches a regional tag to its language", () => {
    expect(negotiateLocale({ acceptLanguage: "fr-FR, en-GB;q=0.8" })).toBe("fr");
    expect(negotiateLocale({ acceptLanguage: "EN-us" })).toBe("en");
    expect(negotiateLocale({ acceptLanguage: "pt-PT" })).toBe("pt-BR");
    expect(negotiateLocale({ acceptLanguage: "zh-CN" })).toBe("zh-Hans");
  });

  it("uses the saved cookie when it names a locale we have", () => {
    expect(negotiateLocale({ cookie: "en", acceptLanguage: "de" })).toBe("en");
  });

  it("ignores a cookie for a locale we don't have and falls back to the default", () => {
    expect(negotiateLocale({ cookie: "xx", acceptLanguage: "ko, sv;q=0.5" })).toBe(DEFAULT_LOCALE);
    expect(negotiateLocale({})).toBe(DEFAULT_LOCALE);
  });
});
