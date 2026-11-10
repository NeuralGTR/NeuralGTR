import { describe, expect, it } from "vitest";

import { linkCitations } from "./citations";
import { decodeEntities, htmlToText } from "./html";
import { groundedMessage, parseQueries } from "./prompt";
import { rankPassages, selectExcerpts, splitPassages } from "./rank";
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
  it("numbers sources and keeps the question", () => {
    const msg = groundedMessage("Why?", sources, ["excerpt a", ""], "2026-11-10");
    expect(msg).toContain("[1] A\nURL: https://a.example/x\nexcerpt a");
    expect(msg).toContain("[2] B\nURL: https://b.example/y\nsnip b");
    expect(msg.endsWith("Question: Why?")).toBe(true);
  });
});

describe("linkCitations", () => {
  it("links known citations only, outside code", () => {
    expect(linkCitations("Fact [1]. Other [3]. `arr[2]`", sources)).toBe("Fact [[1]](https://a.example/x). Other [3]. `arr[2]`");
    expect(linkCitations("x [2](already) y", sources)).toBe("x [2](already) y");
    expect(linkCitations("```\nx[1]\n```", sources)).toBe("```\nx[1]\n```");
  });
});

describe("url guard", () => {
  it("blocks private and local addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    expect(isPublicIp("8.8.8.8")).toBe(true);
    expect(isPublicIp("2606:4700::1111")).toBe(true);
  });
  it("only allows public http(s) URLs", () => {
    expect(checkUrl("https://example.com/a")).not.toBeNull();
    for (const u of ["file:///etc/passwd", "http://localhost:3000", "http://127.0.0.1/", "http://[::1]/", "http://user:pw@example.com", "ftp://x.com", "nope"]) {
      expect(checkUrl(u), u).toBeNull();
    }
  });
});
