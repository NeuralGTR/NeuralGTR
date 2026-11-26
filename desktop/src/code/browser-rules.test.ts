import { describe, expect, it } from "vitest";

import { dockRect, findScript, normalizeAddress, pageAllowed, parseViewOp } from "./browser-rules.js";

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

  const win = { width: 1400, height: 900 };
  it.each<[string, unknown, number, ReturnType<typeof dockRect>]>([
    ["the panel's area as is", { x: 640, y: 120, width: 760, height: 780 }, 1, { x: 640, y: 120, width: 760, height: 780 }],
    ["scaled by the page's zoom", { x: 500, y: 100, width: 200, height: 300 }, 1.25, { x: 625, y: 125, width: 250, height: 375 }],
    ["cut to the window", { x: 1200, y: 800, width: 400, height: 400 }, 1, { x: 1200, y: 800, width: 200, height: 100 }],
    ["cut at the top left", { x: -50, y: -10, width: 100, height: 100 }, 1, { x: 0, y: 0, width: 50, height: 90 }],
    ["outside the window", { x: 1500, y: 0, width: 100, height: 100 }, 1, null],
    ["no area", { x: 10, y: 10, width: 0, height: 100 }, 1, null],
    ["not numbers", { x: "10", y: 0, width: 100, height: 100 }, 1, null],
    ["infinite", { x: 0, y: 0, width: Infinity, height: 100 }, 1, null],
    ["a bad zoom", { x: 0, y: 0, width: 100, height: 100 }, 0, null],
    ["no rectangle", null, 1, null],
  ])("docks %s", (_name, raw, zoom, want) => expect(dockRect(raw, zoom, win)).toEqual(want));

  it.each<[Record<string, unknown>, ReturnType<typeof parseViewOp>]>([
    [{ op: "state" }, { op: "state" }],
    [{ op: "back", url: "x" }, { op: "back" }],
    [{ op: "dock", rect: { x: 1 } }, { op: "dock", rect: { x: 1 } }],
    [{ op: "open", url: "localhost:3000" }, { op: "open", url: "localhost:3000" }],
    [{ op: "open" }, null],
    [{ op: "open", url: "x".repeat(3000) }, null],
    [{ op: "eval", code: "1" }, null],
    [{}, null],
  ])("reads the panel request %j", (raw, want) => expect(parseViewOp(raw)).toEqual(want));
});
