import { describe, expect, it } from "vitest";

import { inline, parse } from "./markdown";

describe("markdown", () => {
  it("parses the blocks replies use", () => {
    const blocks = parse("# Title\n\nSome **bold** text.\n\n- one\n- two\n\n1. a\n2. b\n\n> quoted\n\n```js\nconst x = 1;\n```");
    expect(blocks.map((b) => b.t)).toEqual(["h", "p", "ul", "ol", "quote", "code"]);
    expect(blocks[5]).toEqual({ t: "code", lang: "js", v: "const x = 1;" });
  });

  it("runs an unclosed fence (a reply still streaming) to the end", () => {
    expect(parse("Here:\n```\nline 1\nline 2")).toEqual([
      { t: "p", c: [{ t: "text", v: "Here:" }] },
      { t: "code", lang: "", v: "line 1\nline 2" },
    ]);
  });

  it("keeps links only for http(s) addresses", () => {
    expect(inline("[site](https://a.example) and [x](javascript:void0)")).toEqual([
      { t: "a", href: "https://a.example", c: [{ t: "text", v: "site" }] },
      { t: "text", v: " and x" },
    ]);
    expect(inline("see https://a.example/page.")).toEqual([
      { t: "text", v: "see " },
      { t: "a", href: "https://a.example/page", c: [{ t: "text", v: "https://a.example/page" }] },
      { t: "text", v: "." },
    ]);
  });

  it("leaves markup in text as text", () => {
    expect(inline("<img src=x onerror=alert(1)> `<b>`")).toEqual([
      { t: "text", v: "<img src=x onerror=alert(1)> " },
      { t: "code", v: "<b>" },
    ]);
  });

  it("doesn't read snake_case or 2*3*4 as emphasis", () => {
    expect(inline("user_browser_tabs and 2*3*4")).toEqual([{ t: "text", v: "user_browser_tabs and 2*3*4" }]);
  });
});
