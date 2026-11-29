import { describe, expect, it } from "vitest";

import { pickLocale, translator } from "./i18n";

// Contract: the main process formats the web app's catalogs (web/src/messages) with ICU, in the closest locale it has.
describe("pickLocale", () => {
  it.each([
    [["en-GB", "de"], ["en"], "en"],
    [["pt-BR"], ["en", "pt-BR"], "pt-BR"],
    [["pt-PT", "en"], ["en", "pt"], "pt"],
    [["ja"], ["en"], "en"],
    [[], ["en"], "en"],
  ])("%j with %j → %s", (preferred, available, want) => {
    expect(pickLocale(preferred, available)).toBe(want);
  });
});

describe("translator", () => {
  it("formats the desktop namespace's messages with their arguments", () => {
    const t = translator("desktop.updates");
    expect(t("version", { version: "1.2.3" })).toBe("Version 1.2.3");
    expect(t("ready", { name: t("readyFallbackName") })).toBe("A new version of NeuralGTR is ready");
  });

  it("returns the key for a message it doesn't have, never a blank", () => {
    expect(translator("desktop.updates")("nope")).toBe("desktop.updates.nope");
  });
});
