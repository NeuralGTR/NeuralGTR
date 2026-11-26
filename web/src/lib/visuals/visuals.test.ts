import { describe, expect, it } from "vitest";

import { chartCsv, formatValue, niceTicks, parseChart, valueExtent } from "./chart";
import { inlineDocument } from "./preview";
import { isCorrect, parseFlashcards, parseQuiz, scoreLine } from "./quiz";
import { calloutKind, quoteBareCallouts, cellNumber, chartableColumns, fileSlug, isNumericColumn, sortRows, tableChart, tableCsv, tableMarkdown, tableTsv, VISUALS_PROMPT } from "./visuals";

describe("parseChart", () => {
  it("reads a bar chart", () => {
    const r = parseChart('{"type":"bar","title":"Sales","x":["Q1","Q2"],"series":[{"name":"EU","data":[1,2]}],"unit":"%"}');
    expect(r.ok && r.spec).toMatchObject({ type: "bar", title: "Sales", x: ["Q1", "Q2"], unit: "%", series: [{ name: "EU", data: [1, 2] }] });
  });

  it("accepts what models tend to write: labels, values, number strings, top-level data", () => {
    const r = parseChart('{"type":"Line","labels":["a","b","c"],"data":["1,000","2.5",null]}');
    expect(r.ok && r.spec.type).toBe("line");
    expect(r.ok && r.spec.series[0].data).toEqual([1000, 2.5, null]);
  });

  it("pads short series and invents missing labels", () => {
    const r = parseChart('{"series":[{"data":[1,2,3]},{"name":"B","data":[4]}]}');
    expect(r.ok && r.spec.x).toEqual(["1", "2", "3"]);
    expect(r.ok && r.spec.series[1].data).toEqual([4, null, null]);
    expect(r.ok && r.spec.series[0].name).toBe("Series 1");
  });

  it("reads scatter points as pairs or objects", () => {
    const r = parseChart('{"type":"scatter","series":[{"name":"s","data":[[1,2],{"x":3,"y":4},["bad"]]}]}');
    expect(r.ok && r.spec.series[0].points).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("keeps one series for pies", () => {
    const r = parseChart('{"type":"pie","x":["a","b"],"series":[{"data":[1,2]},{"data":[3,4]}]}');
    expect(r.ok && r.spec.series).toHaveLength(1);
  });

  it("rejects broken JSON, unknown types and charts with no numbers", () => {
    expect(parseChart("{nope").ok).toBe(false);
    expect(parseChart('{"type":"radar","data":[1]}').ok).toBe(false);
    expect(parseChart('{"type":"bar","data":["x"]}').ok).toBe(false);
    expect(parseChart("[1,2]").ok).toBe(false);
  });
});

describe("chart math", () => {
  it("makes nice ticks that cover the range", () => {
    expect(niceTicks(0, 10)).toEqual([0, 2, 4, 6, 8, 10]);
    const t = niceTicks(-3, 47);
    expect(t[0]).toBeLessThanOrEqual(-3);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(47);
    expect(niceTicks(5, 5)).toContain(0);
    expect(niceTicks(0, 0)).toEqual([0, 1]);
  });

  it("includes zero for bars and sums stacks", () => {
    const r = parseChart('{"type":"bar","stacked":true,"x":["a","b"],"series":[{"data":[5,6]},{"data":[5,-2]}]}');
    expect(r.ok && valueExtent(r.spec)).toEqual([-2, 10]);
    const l = parseChart('{"type":"line","x":["a","b"],"series":[{"data":[50,60]}]}');
    expect(l.ok && valueExtent(l.spec)).toEqual([50, 60]);
  });

  it("formats values compactly with units", () => {
    expect(formatValue(1234)).toBe("1,234");
    expect(formatValue(12_500)).toBe("12.5K");
    expect(formatValue(3_400_000, "$")).toBe("$3.4M");
    expect(formatValue(-2000, "$")).toBe("-$2,000");
    expect(formatValue(0.04213)).toBe("0.0421");
    expect(formatValue(42, "%")).toBe("42%");
    expect(formatValue(12, "ms")).toBe("12 ms");
  });

  it("exports CSV", () => {
    const r = parseChart('{"x":["a, b","c"],"series":[{"name":"N","data":[1,null]}]}');
    expect(r.ok && chartCsv(r.spec)).toBe(',N\n"a, b",1\nc,');
  });
});

describe("tables", () => {
  const data = {
    head: ["Model", "Params", "Score"],
    rows: [
      ["b", "1.2B", "71%"],
      ["a", "500M", "68%"],
      ["c", "", "80%"],
    ],
  };

  it("reads numbers from cells", () => {
    expect(cellNumber("1,234")).toBe(1234);
    expect(cellNumber("$5.2")).toBe(5.2);
    expect(cellNumber("-3%")).toBe(-3);
    expect(cellNumber("1.2B")).toBe(1.2e9);
    expect(cellNumber("12 ms")).toBe(12);
    expect(cellNumber("~40")).toBe(40);
    expect(cellNumber("hello")).toBeNull();
    expect(cellNumber("2024-01-02")).toBeNull();
  });

  it("detects numeric columns", () => {
    expect(isNumericColumn(data.rows, 0)).toBe(false);
    expect(isNumericColumn(data.rows, 1)).toBe(true);
  });

  it("sorts numbers numerically and puts blanks last", () => {
    expect(sortRows(data.rows, 1, "asc").map((r) => r[0])).toEqual(["a", "b", "c"]);
    expect(sortRows(data.rows, 1, "desc").map((r) => r[0])).toEqual(["b", "a", "c"]);
    expect(sortRows(data.rows, 0, "desc").map((r) => r[0])).toEqual(["c", "b", "a"]);
    expect(sortRows([["item 10"], ["item 9"]], 0, "asc").map((r) => r[0])).toEqual(["item 9", "item 10"]);
  });

  it("exports CSV, TSV and markdown", () => {
    expect(tableCsv({ head: ["a"], rows: [['x "y"']] })).toBe('a\n"x ""y"""');
    expect(tableTsv({ head: ["a", "b"], rows: [["1\t2", "3"]] })).toBe("a\tb\n1 2\t3");
    expect(tableMarkdown(data).split("\n")[1]).toBe("| --- | ---: | ---: |");
  });

  it("charts one numeric column at a time against the first text column", () => {
    expect(chartableColumns(data)).toEqual([1, 2]);
    const spec = parseChart(tableChart(data, 2) ?? "");
    expect(spec.ok && spec.spec).toMatchObject({ x: ["b", "a", "c"], unit: "%", series: [{ name: "Score", data: [71, 68, 80] }] });
    expect(tableChart(data, 0)).toBeNull();
    expect(chartableColumns({ head: ["a"], rows: [["x"], ["y"]] })).toEqual([]);
  });
});

describe("quiz", () => {
  it("reads answers as an index, letter, option text or list", () => {
    const r = parseQuiz(
      JSON.stringify({
        title: "T",
        questions: [
          { question: "1?", options: ["A) x", "B) y"], answer: 1 },
          { question: "2?", options: ["x", "y", "z"], answer: "C" },
          { question: "3?", options: ["x", "y"], answer: "x", explanation: "because" },
          { question: "4?", options: ["x", "y", "z"], answer: [2, 0] },
          { question: "5?", answer: false },
          { question: "broken", options: ["x"], answer: 0 },
        ],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const qs = r.value.questions;
    expect(qs).toHaveLength(5);
    expect(qs[0]).toMatchObject({ options: ["x", "y"], answers: [1] });
    expect(qs[1].answers).toEqual([2]);
    expect(qs[2]).toMatchObject({ answers: [0], explanation: "because" });
    expect(qs[3].answers).toEqual([0, 2]);
    expect(qs[4]).toMatchObject({ options: ["True", "False"], answers: [1] });
  });

  it("scores exact matches only", () => {
    const q = { question: "", options: ["a", "b", "c"], answers: [0, 2] };
    expect(isCorrect(q, [2, 0])).toBe(true);
    expect(isCorrect(q, [0])).toBe(false);
    expect(scoreLine(3, 4)).toBe("3 of 4 correct (75%)");
  });

  it("rejects quizzes without complete questions", () => {
    expect(parseQuiz("nope").ok).toBe(false);
    expect(parseQuiz('{"questions":[{"question":"q","options":["a","b"]}]}').ok).toBe(false);
  });

  it("reads flashcards in several shapes", () => {
    const r = parseFlashcards('{"cards":[{"front":"a","back":"b"},{"term":"c","definition":"d"},["e","f"],{"front":"x"}]}');
    expect(r.ok && r.value.cards).toEqual([
      { front: "a", back: "b" },
      { front: "c", back: "d" },
      { front: "e", back: "f" },
    ]);
    expect(parseFlashcards("[]").ok).toBe(false);
  });
});

describe("callouts and helpers", () => {
  it("quotes a callout marker written without its blockquote", () => {
    expect(quoteBareCallouts("Intro.\n[!NOTE] Keep backups.\nThey save you.\n\nAfter.")).toBe(
      "Intro.\n\n> [!NOTE]\n> Keep backups.\n> They save you.\n\nAfter.",
    );
    expect(quoteBareCallouts("[!warning]\nCareful")).toBe("> [!WARNING]\n> Careful");
    expect(quoteBareCallouts("> [!TIP] already quoted")).toBe("> [!TIP] already quoted");
    expect(quoteBareCallouts("```md\n[!NOTE] in code\n```")).toBe("```md\n[!NOTE] in code\n```");
    expect(quoteBareCallouts("Mentions [!NOTE] mid-line")).toBe("Mentions [!NOTE] mid-line");
  });

  it("makes one callout of markers stacked with nothing between them, of the last kind", () => {
    expect(quoteBareCallouts("[!TIP]\n[!TIP]\n**Rule:** rebase local only.")).toBe("> [!TIP]\n> **Rule:** rebase local only.");
    expect(quoteBareCallouts("[!TIP]\n[!NOTE]\nUse HTTPS.")).toBe("> [!NOTE]\n> Use HTTPS.");
    // Two callouts with their own text stay two.
    expect(quoteBareCallouts("[!TIP]\nOne.\n\n[!WARNING]\nTwo.")).toBe("> [!TIP]\n> One.\n\n> [!WARNING]\n> Two.");
  });

  it("finds GitHub alert markers", () => {
    expect(calloutKind("[!NOTE]\nhello")).toBe("note");
    expect(calloutKind("  [!warning] careful")).toBe("warning");
    expect(calloutKind("just a quote")).toBeNull();
  });

  it("makes file names", () => {
    expect(fileSlug("Revenue by Region, 2024", "chart")).toBe("revenue-by-region-2024");
    expect(fileSlug(undefined, "chart")).toBe("chart");
  });

  it("tells the model every block the chat draws", () => {
    for (const fence of ["```chart", "```mermaid", "```svg", "```quiz", "```flashcards", "[!NOTE]"]) expect(VISUALS_PROMPT).toContain(fence);
  });

  it("builds inline diagram frames that report their size, escaping Mermaid code", () => {
    const doc = inlineDocument({ lang: "mermaid", code: "graph TD; A-->B</pre><script>" }, false, "x1");
    expect(doc).toContain("A--&gt;B&lt;/pre&gt;&lt;script&gt;");
    expect(doc).toContain('"x1"');
    expect(doc).toContain('securityLevel: "strict"');
    expect(inlineDocument({ lang: "svg", code: "<svg></svg>" }, true, "y")).toContain('<div id="v"><svg></svg></div>');
  });
});
