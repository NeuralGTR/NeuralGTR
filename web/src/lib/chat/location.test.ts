import { afterEach, describe, expect, it, vi } from "vitest";

import { LOCATION_ASK_KEY, LOCATION_SKIP_KEY, needsLocation, shouldAskLocation } from "./location";

describe("needsLocation", () => {
  it.each([
    "best ramen near me",
    "Is there a pharmacy open now?",
    "what's the weather tomorrow",
    "will it rain this weekend?",
    "nearest train station",
    "what's happening in my city tonight",
    "local news",
    "when is sunset today",
  ])("asks for %s", (text) => expect(needsLocation(text)).toBe(true));

  it.each([
    "weather in Paris tomorrow",
    "forecast for Lagos this week",
    "explain how rain forms",
    "write a python function to sort a list",
    "what's the capital of Peru?",
    "here is my code, why does it fail?",
  ])("doesn't ask for %s", (text) => expect(needsLocation(text)).toBe(false));
});

describe("shouldAskLocation", () => {
  afterEach(() => vi.unstubAllGlobals());
  const storage = (items: Record<string, string>) => ({
    getItem: (k: string) => items[k] ?? null,
  });

  it("asks only without a location and while the user hasn't opted out", () => {
    vi.stubGlobal("window", {
      localStorage: storage({}),
      sessionStorage: storage({}),
    });
    expect(shouldAskLocation("", "restaurants near me")).toBe(true);
    expect(shouldAskLocation("Berlin, Germany", "restaurants near me")).toBe(false);
    expect(shouldAskLocation("", "what is 2+2")).toBe(false);
    vi.stubGlobal("window", {
      localStorage: storage({ [LOCATION_ASK_KEY]: "never" }),
      sessionStorage: storage({}),
    });
    expect(shouldAskLocation("", "restaurants near me")).toBe(false);
    vi.stubGlobal("window", {
      localStorage: storage({}),
      sessionStorage: storage({ [LOCATION_SKIP_KEY]: "1" }),
    });
    expect(shouldAskLocation("", "restaurants near me")).toBe(false);
  });
});
