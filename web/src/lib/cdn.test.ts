import { afterEach, describe, expect, it, vi } from "vitest";

import { CDN_META, cdnBase, cdnUrl, DEFAULT_CDN } from "@/lib/cdn";

afterEach(() => vi.unstubAllGlobals());

describe("the library mirror", () => {
  it.each([
    [undefined, DEFAULT_CDN],
    ["", DEFAULT_CDN],
    ["https://mirror.example.com", "https://mirror.example.com/"],
    ["https://mirror.example.com/jsd//", "https://mirror.example.com/jsd/"],
    // Only a plain https address: anything else is jsDelivr, so a typo can't send the scripts elsewhere.
    ["http://mirror.example.com", DEFAULT_CDN],
    ["https://user:pw@mirror.example.com", DEFAULT_CDN],
    ["https://mirror.example.com/?x=1", DEFAULT_CDN],
    ["javascript:alert(1)", DEFAULT_CDN],
    ["not a url", DEFAULT_CDN],
  ])("NEURALGTR_CDN_URL %j is %s", (raw, base) => expect(cdnBase(raw)).toBe(base));

  it("reads the address the page was served with, checked again", () => {
    expect(cdnUrl("npm/mermaid@12.2.0/dist/mermaid.esm.min.mjs")).toBe("https://cdn.jsdelivr.net/npm/mermaid@12.2.0/dist/mermaid.esm.min.mjs");
    const page = (content: string) => ({ querySelector: (q: string) => (q === `meta[name="${CDN_META}"]` ? { content } : null) });
    vi.stubGlobal("document", page("https://mirror.example.com/jsd/"));
    expect(cdnUrl("pyodide/v314.0.7/full/")).toBe("https://mirror.example.com/jsd/pyodide/v314.0.7/full/");
    vi.stubGlobal("document", page("http://evil.example/"));
    expect(cdnUrl("x.js")).toBe("https://cdn.jsdelivr.net/x.js");
  });
});
