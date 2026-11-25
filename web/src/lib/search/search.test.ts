import { describe, expect, it } from "vitest";

import { citedNumbers, linkCitations, sourcesForReply, stripCitations } from "./citations";
import { decodeEntities, htmlToText } from "./html";
import { groundedMessage, groundedSampling, parseQueries, sourceText } from "./prompt";
import { looksLikeReferences, rankPassages, selectExcerpts, splitPassages } from "./rank";
import { checkUrl, isPublicIp } from "./url-guard";

const sources = [
  { n: 1, title: "A", url: "https://a.example/x", snippet: "snip a" },
  { n: 2, title: "B", url: "https://b.example/y", snippet: "snip b" },
];

describe("htmlToText", () => {
  it("keeps readable text, drops scripts and navigation", () => {
    const { title, text } = htmlToText(
      "<html><head><title>T &amp; U</title><script>var x=1</script></head><body><nav>Menu</nav>" +
        "<main><h1>Head</h1><p>Hello&nbsp;<b>world</b> &#8212; &#x41;</p><style>p{}</style></main></body></html>",
    );
    expect(title).toBe("T & U");
    expect(text).toBe("Head\nHello world — A");
  });
  it("decodes entities and leaves unknown ones", () => {
    expect(decodeEntities("&lt;a&gt; &bogus; &#0;")).toBe("<a> &bogus; &#0;");
  });
});

describe("ranking", () => {
  const docs = [
    "Cats are small mammals that people keep as pets. They sleep a lot during the day.\nUnrelated text about weather patterns and clouds over the ocean.",
    "The Eiffel Tower is in Paris and was finished in 1889 for the World's Fair held in the city.",
  ];
  it("splits into passages under twice the size", () => {
    const parts = splitPassages("word ".repeat(2000), 200);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.every((p) => p.length <= 400)).toBe(true);
  });
  it("scores matching passages highest", () => {
    const best = rankPassages(docs, "when was the Eiffel Tower finished", 100).sort((a, b) => b.score - a.score)[0];
    expect(best.doc).toBe(1);
    expect(best.score).toBeGreaterThan(0);
  });
  it("respects the character budget", () => {
    const ex = selectExcerpts(docs, "Eiffel Tower Paris cats pets", 120, 100);
    expect(ex).toHaveLength(2);
    expect(ex.join("").length).toBeLessThanOrEqual(120);
    expect(ex[1]).toContain("Eiffel");
  });
});

describe("prompts", () => {
  it("parses query lists and strips numbering", () => {
    expect(parseQueries('Here are queries:\n1. "eiffel tower height"\n- eiffel tower height\n* paris landmarks', "q")).toEqual([
      "q",
      "eiffel tower height",
      "paris landmarks",
    ]);
  });
  it("always searches the question and drops looping queries", () => {
    expect(parseQueries("", "  what   is  this ")).toEqual(["what is this"]);
    expect(parseQueries("cup winner cup winner cup winner cup winner\nWHAT IS THIS", "what is this")).toEqual(["what is this"]);
  });
  it("keeps the asked year and drops years the query writer guessed", () => {
    expect(parseQueries("best phones 2025\nbest phones 2025 reviews", "best phones 2026")).toEqual([
      "best phones 2026",
      "best phones 2026 reviews",
    ]);
    expect(parseQueries("latest iphone 2025\niphone price 2026", "latest iphone price", "", "2026-11-24")).toEqual([
      "latest iphone price",
      "latest iphone",
      "iphone price 2026",
    ]);
    expect(parseQueries("world cup 2018 final score", "what was the final score?", "Who won the World Cup in 2018?")).toEqual([
      "what was the final score?",
      "world cup 2018 final score",
    ]);
    expect(parseQueries("news 2026", "news 2025", "Current date and time for the user: 24 November 2026")).toEqual([
      "news 2025",
    ]);
  });
  it("numbers sources and keeps the question", () => {
    const msg = groundedMessage("Why?", sources, ["excerpt a", ""], "2026-11-10");
    expect(msg).toContain("[1] A\nURL: https://a.example/x\nsnip a\nexcerpt a");
    expect(msg).toContain("[2] B\nURL: https://b.example/y\nsnip b");
    expect(msg.endsWith("Question: Why?")).toBe(true);
  });
});

describe("excerpt quality", () => {
  it("drops reference lists and footnote markers, keeps table cells apart", () => {
    const html = `<main><p>The B28 is built by BEML.<sup class="reference">[1]</sup></p>
      <table><tr><th>Train</th><th>Top speed</th></tr><tr><td>E5</td><td>320 km/h</td></tr><tr><td>B28</td><td>280 km/h</td></tr></table>
      <div class="reflist"><ol class="references"><li>"After B28, Railways plans B35 bullet train". Retrieved 2026-04-26.</li></ol></div></main>`;
    const { text } = htmlToText(html);
    expect(text).toContain("The B28 is built by BEML.");
    expect(text).not.toContain("[1]");
    expect(text).not.toContain("B35");
    expect(text).toContain("E5 | 320 km/h;");
    expect(text).toContain("B28 | 280 km/h;");
  });
  it("ranks citation lists below real text", () => {
    const refs = '"BEML sets timeline for B28 bullet train production". Retrieved 2026-02-20. ↑ "After B28, Railways plans B35 bullet train". Retrieved 2026-04-26.';
    const prose = "The B28 bullet train is designed for 280 km/h and built by BEML in Bengaluru for the Mumbai-Ahmedabad corridor.";
    expect(looksLikeReferences(refs)).toBe(true);
    expect(looksLikeReferences(prose)).toBe(false);
    const ranked = rankPassages([refs, prose], "B28 bullet train").sort((a, b) => b.score - a.score);
    expect(ranked[0].text).toBe(prose);
  });
  it("gives the search snippet before the page excerpt, once", () => {
    expect(sourceText("A summary.", "Page text.")).toBe("A summary.\nPage text.");
    expect(sourceText("A summary.", "Intro. A summary. More.")).toBe("Intro. A summary. More.");
    expect(sourceText("A summary.", "")).toBe("A summary.");
  });
});

describe("groundedSampling", () => {
  it("turns DRY off and caps the temperature", () => {
    expect(groundedSampling(0.7)).toEqual({ dry_multiplier: 0, repeat_penalty: 1.05, temperature: 0.3 });
    expect(groundedSampling(0.1).temperature).toBe(0.1);
    expect(groundedSampling(undefined).temperature).toBe(0.3);
    expect(groundedSampling(-1).temperature).toBe(0);
  });
});

describe("linkCitations", () => {
  it("links known citations only, outside code", () => {
    expect(linkCitations("Fact [1]. Other [3]. `arr[2]`", sources)).toBe("Fact [[1]](https://a.example/x). Other [3]. `arr[2]`");
    expect(linkCitations("x [2](already) y", sources)).toBe("x [2](already) y");
    expect(linkCitations("```\nx[1]\n```", sources)).toBe("```\nx[1]\n```");
  });
});

describe("stripCitations", () => {
  it("drops known citation numbers and the space before them, outside code", () => {
    expect(stripCitations("Projected $2,813 [1]. Costs differ [1], [2]. Both [1][2].", sources)).toBe("Projected $2,813. Costs differ. Both.");
    expect(stripCitations("Unknown [7] stays. `arr[1]` stays.\n```\nx [2]\n```", sources)).toBe("Unknown [7] stays. `arr[1]` stays.\n```\nx [2]\n```");
    expect(stripCitations("A link [1](https://x.example) stays", sources)).toBe("A link [1](https://x.example) stays");
    expect(stripCitations("No sources [1].", [])).toBe("No sources [1].");
  });
});

describe("url guard", () => {
  it("blocks private and local addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "[::ffff:a9fe:a9fe]", "::ffff:c0a8:101", "64:ff9b::a00:1", "::127.0.0.1", "2002:7f00:1::", "fec0::1"]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    expect(isPublicIp("8.8.8.8")).toBe(true);
    expect(isPublicIp("2606:4700::1111")).toBe(true);
    expect(isPublicIp("::ffff:808:808")).toBe(true);
    expect(isPublicIp("2002:808:808::1")).toBe(true);
  });
  it("only allows public http(s) URLs", () => {
    expect(checkUrl("https://example.com/a")).not.toBeNull();
    expect(checkUrl("https://8.8.8.8/")).not.toBeNull();
    for (const u of ["file:///etc/passwd", "http://localhost:3000", "http://127.0.0.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://user:pw@example.com", "ftp://x.com", "nope", "http:///go/v1/AalIyev", "https:///x.com", "http://intranet/page"]) {
      expect(checkUrl(u), u).toBeNull();
    }
  });
});

describe("source list under a reply", () => {
  const src = (n: number) => ({ n, title: `T${n}`, url: `https://s${n}.example/`, snippet: "" });
  it("lists cited sources first, in citation order, then the rest", () => {
    const list = sourcesForReply("B is fast [3]. A too [1][3]. `[2]` is code.", [src(1), src(2), src(3)]);
    expect(list.map((s) => [s.n, s.cited])).toEqual([
      [3, true],
      [1, true],
      [2, false],
    ]);
  });
  it("still lists every source when the reply cites none, and ignores made-up numbers", () => {
    expect(sourcesForReply("No citations here [9].", [src(1), src(2)]).map((s) => s.n)).toEqual([1, 2]);
    expect(citedNumbers("see [2] and [2] and [10]")).toEqual([2, 10]);
  });
});

describe("dated sources", () => {
  it("adds a Published line when the date is known", () => {
    const msg = groundedMessage("Q?", [{ n: 1, title: "A", url: "https://a.example/x", snippet: "s", published: "2026-11-20" }], [""], "2026-11-24");
    expect(msg).toContain("[1] A\nURL: https://a.example/x\nPublished: 2026-11-20\ns");
    expect(msg).toContain("prefer the most recent");
  });
});
