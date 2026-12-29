import { describe, expect, it } from "vitest";

import type { SearchSource } from "@/types/chat";

import { repeatedItems, sourceFigures, sourceNames, unverifiedFigures, unverifiedNames } from "./verify";

const src = (n: number, text: string): SearchSource => ({ n, title: `S${n}`, url: `https://s${n}.example/`, snippet: "", figures: sourceFigures(text) });

describe("sourceFigures", () => {
  it("reads numbers, decimals, percentages, thousands and ordinal words", () => {
    const f = sourceFigures("GDP $4.06 trillion in 2026, growth 7.0%, 4,060 billion, sixth-largest, Q4.");
    expect(f).toEqual(expect.arrayContaining(["4.06", "2026", "7", "4060", "6"]));
    expect(f).not.toContain("4"); // the 4 in "Q4" is part of a word
  });
});

describe("unverifiedFigures", () => {
  // v6's India GDP answer, against what its cited sources said.
  const sources = [
    src(3, "India GDP (2026) - Worldometer. GDP 2026: $4.06 trillion. GDP 2025: $3.91 trillion. Growth 7.0%."),
    src(5, "India sixth-largest economy at $3.92 trillion nominal GDP in FY26."),
  ];
  const reply = [
    "According to the IMF, India's GDP for 2026 is estimated at $3.92 trillion, or $4.05 trillion in US dollars. [3]",
    "",
    "The GDP growth rate for India in Q4 2026 is expected to be around 7.0%, which would put it at a global ranking of around 18th. [5]",
  ].join("\n");

  it("flags figures the cited source doesn't have, including a citation after the full stop", () => {
    expect(unverifiedFigures(reply, sources)).toEqual([
      { figure: "3.92", cited: [3] },
      { figure: "4.05", cited: [3] },
      { figure: "7.0%", cited: [5] },
      { figure: "18th", cited: [5] },
    ]);
  });

  it("passes figures that are in the cited sources, rounded or not", () => {
    const good = "India's GDP for 2026 is about $4.06 trillion [3], roughly $4.1 trillion. It is the sixth-largest economy [5], with $3.92 trillion in FY26 [5].";
    expect(unverifiedFigures(good, sources)).toEqual([]);
  });

  it("skips years, small counts, uncited sentences, code and sources without figures", () => {
    const text = "In 2026 there were 3 reports [3]. Elsewhere it is 99 trillion.\n\nRun `x = 77` here [3].\n\n- 1. item [3]";
    expect(unverifiedFigures(text, sources)).toEqual([]);
    const old = sources.map((s) => ({ ...s, figures: undefined }));
    expect(unverifiedFigures(reply, old)).toEqual([]);
  });

  it("checks a sentence against every source it cites", () => {
    expect(unverifiedFigures("Estimates are $4.06 trillion and $3.92 trillion [3][5].", sources)).toEqual([]);
    expect(unverifiedFigures("Estimates are $4.06 trillion and $5.5 trillion [3][5].", sources)).toEqual([{ figure: "5.5", cited: [3, 5] }]);
  });
});

const named = (n: number, text: string): SearchSource => ({ n, title: `S${n}`, url: `https://s${n}.example/`, snippet: "", names: sourceNames(text) });

describe("unverifiedNames", () => {
  const sources = [
    named(1, "Tarn Foods is a food company based in Ostrick. It was founded in 1952 by Ela Vost."),
    named(2, "Brisk Mole Foods is a food company based in Ostrick. It was founded in 1931 by Ada Brisk and Lev Mole."),
  ];

  it("flags a name the cited source doesn't mention", () => {
    const reply = "1. **Tarn Foods**, founded by Ela Vost in 1952 [1]\n2. **Brisk Mole Foods**, founded by Sam Walton [2]";
    expect(unverifiedNames(reply, sources)).toEqual([{ figure: "Sam Walton", cited: [2] }]);
  });

  it("flags a name cited to the wrong source and a bold item name no source has", () => {
    expect(unverifiedNames("Tarn Foods was founded by Ada Brisk [1].", sources)).toEqual([{ figure: "Ada Brisk", cited: [1] }]);
    expect(unverifiedNames("- **Kemsby Mills**, founded in 1907 [1]", sources)).toEqual([{ figure: "Kemsby Mills", cited: [1] }]);
  });

  it("leaves grammar words, sentence openers and names in the sources alone", () => {
    const good = "According to the results, Tarn Foods was founded by Ela Vost [1]. Despite that, Brisk Mole Foods is older [2]. However, both are in Ostrick [1][2].";
    expect(unverifiedNames(good, sources)).toEqual([]);
    expect(unverifiedNames("Tarn Foods's founder, Ela Vost, lives in Ostrick [1].", sources)).toEqual([]);
  });

  it("skips uncited sentences and sources saved without names", () => {
    expect(unverifiedNames("Walmart was founded by Sam Walton.", sources)).toEqual([]);
    expect(unverifiedNames("Founded by Sam Walton [1].", sources.map((s) => ({ ...s, names: undefined })))).toEqual([]);
  });
});

describe("repeatedItems", () => {
  it("finds items one list names twice", () => {
    // v6 on "single founder companies" (2026-11-24): Walmart and eBay came up twice.
    const reply = ["Here are some:", "1. **Walmart** - Sam Walton", "2. **eBay** - Pierre Omidyar", "3. Amazon - Jeff Bezos", "4. **Walmart** - again", "5. eBay: again"].join("\n");
    expect(repeatedItems(reply)).toEqual(["Walmart", "eBay"]);
  });

  it("allows the same name in separate lists and in sub-items", () => {
    const reply = ["## Best overall", "- **Nobu** - sushi", "- **Zuma** - izakaya", "", "## Best views", "- **Nobu** - sea view", "", "- **Ossiano**, underwater", "  - **Ossiano**, the tasting menu"].join("\n");
    expect(repeatedItems(reply)).toEqual([]);
  });
});
