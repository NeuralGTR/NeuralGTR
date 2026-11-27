import { describe, expect, it } from "vitest";

import { MERMAID_URL, previewDocument, previewLang } from "@/lib/visuals/preview";

describe("preview", () => {
  it("knows which blocks can be previewed", () => {
    expect(previewLang("html", "<p>hi</p>")).toBe("html");
    expect(previewLang("xml", "<svg viewBox='0 0 1 1'></svg>")).toBe("svg");
    expect(previewLang("mermaid", "graph TD; A-->B")).toBe("mermaid");
    expect(previewLang("python", "print(1)")).toBeNull();
  });

  it("builds a document for each kind", () => {
    expect(previewDocument({ lang: "html", code: "<!doctype html><p>x</p>" }, false)).toBe("<!doctype html><p>x</p>");
    expect(previewDocument({ lang: "svg", code: "<svg></svg>" }, true)).toContain("<svg></svg>");
    const m = previewDocument({ lang: "mermaid", code: "graph TD; A-->B" }, false);
    expect(m).toContain(MERMAID_URL);
    expect(m).toContain("A--&gt;B");
  });

  it("shows an artifact's picture only when it is an image data URL", () => {
    expect(previewDocument({ lang: "image", code: "data:image/png;base64,iVBORw==" }, false)).toContain('<img alt="" src="data:image/png;base64,iVBORw=="');
    for (const code of ['data:text/html;base64,PHA+', 'x" onerror="alert(1)', "https://example.com/a.png"]) expect(previewDocument({ lang: "image", code }, false)).not.toContain("<img");
    expect(previewDocument({ lang: "markdown", code: "# <b>" }, false)).toContain("# &lt;b&gt;");
  });
});
