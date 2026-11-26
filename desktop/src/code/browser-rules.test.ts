import { describe, expect, it } from "vitest";

import { findScript, normalizeAddress, pageAllowed } from "./browser-rules.js";

describe("the agent's browser", () => {
  it.each<[string, boolean]>([
    ["http://localhost:3000/", true],
    ["https://127.0.0.1:8443/app", true],
    ["http://[::1]:5173", true],
    ["http://myapp.localhost:3000", true],
    ["file:///work/proj/index.html", true],
    ["file:///work/proj/sub/page.html", true],
    ["https://example.com/", false],
    ["http://localhost.evil.com/", false],
    ["http://192.168.1.5:3000/", false],
    ["http://user:pw@localhost:3000/", false],
    ["file:///work/other/index.html", false],
    ["file:///work/proj/../secret.html", false],
    ["file:///work/proj", false],
    ["javascript:alert(1)", false],
    ["data:text/html,hi", false],
  ])("opens %s: %s", (url, ok) => expect(pageAllowed(url, "/work/proj") !== null).toBe(ok));

  it.each<[string, string]>([
    ["3000", "http://localhost:3000"],
    ["5173/about", "http://localhost:5173/about"],
    ["localhost:8080", "http://localhost:8080"],
    ["127.0.0.1:4000/x", "http://127.0.0.1:4000/x"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["index.html", "index.html"],
  ])("reads the address %s as %s", (raw, want) => expect(normalizeAddress(raw)).toBe(want));

  it("puts the target into the page script as data, never as code", () => {
    const s = findScript({ selector: '"); alert(1); ("' }, false);
    expect(s).toContain(JSON.stringify({ selector: '"); alert(1); ("' }));
  });
});
