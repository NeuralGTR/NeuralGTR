import { describe, expect, it } from "vitest";

import { IMPORT_IDLE, importTransition, type ImportState } from "./import-machine";
import { connectionOf, moveRow, recentSites, shortAddress } from "./panel";

describe("the browser panel", () => {
  it("shows a padlock only for a website that loaded over https", () => {
    const at = (url: string, kind: "local" | "web", problem?: "certificate" | "offline") =>
      connectionOf({ open: true, url, kind, ...(problem ? { problem: { kind: problem, url, code: "" } } : {}) });
    expect(at("https://a.test/", "web")).toBe("secure");
    expect(at("http://a.test/", "web")).toBe("insecure");
    expect(at("https://a.test/", "web", "certificate")).toBe("certificate");
    expect(at("https://a.test/", "web", "offline")).toBeNull();
    expect(at("https://localhost:3000/", "local")).toBe("local");
    expect(connectionOf({ open: false, url: "", kind: null })).toBeNull();
  });
  it("keeps http:// in the address, since it is a warning", () => {
    expect(shortAddress("https://a.test/")).toBe("a.test");
    expect(shortAddress("https://a.test/x/")).toBe("a.test/x/");
    expect(shortAddress("http://a.test/")).toBe("http://a.test/");
  });
  it("lists each site once, newest first", () => {
    const v = (url: string) => ({ url, title: "", at: 0 });
    expect(recentSites([v("https://b.test/1"), v("https://www.a.test/"), v("https://b.test/2"), v("file:///x")])).toEqual([
      { site: "https://b.test", name: "b.test" },
      { site: "https://www.a.test", name: "a.test" },
    ]);
  });
  it("moves through the suggestions and back to the typed words", () => {
    expect([moveRow(-1, 1, 2), moveRow(1, 1, 2), moveRow(-1, -1, 2), moveRow(-1, 1, 0)]).toEqual([0, -1, 1, -1]);
  });
});

describe("importing sign-ins", () => {
  const sites = { status: "sites" as const, browser: "firefox", profiles: [{ id: "a", name: "A", sites: [{ site: "x.test", cookies: 2 }] }, { id: "b", name: "B", sites: [] }] };
  const picking = importTransition(importTransition(IMPORT_IDLE, { type: "look", browser: "firefox", run: 1 }), { type: "looked", run: 1, found: sites });
  it("imports only what was ticked, in the profile shown", () => {
    expect(importTransition(picking, { type: "import", run: 2 })).toBe(picking);
    const ticked = importTransition(picking, { type: "toggle", site: "x.test", max: 25 });
    expect(ticked).toMatchObject({ picked: ["x.test"] });
    expect(importTransition(ticked, { type: "profile", id: "b" })).toMatchObject({ profile: "b", picked: [] });
    expect(importTransition(ticked, { type: "toggle", site: "y.test", max: 1 })).toBe(ticked);
    const going = importTransition(ticked, { type: "import", run: 2 });
    expect(importTransition(going, { type: "imported", run: 2, result: { status: "done", imported: 2, skipped: 0 } })).toMatchObject({ step: "done", imported: 2 });
  });
  it("drops the answer to a request the user left", () => {
    const again: ImportState = { step: "looking", run: 3, browser: "chrome" };
    expect(importTransition(again, { type: "looked", run: 1, found: sites })).toBe(again);
    expect(importTransition(IMPORT_IDLE, { type: "looked", run: 1, found: sites })).toBe(IMPORT_IDLE);
    expect(importTransition(again, { type: "failed", run: 1, error: "x" })).toBe(again);
  });
  it("goes back quietly when the user says no, and says why when the browser does", () => {
    const looking: ImportState = { step: "looking", run: 1, browser: "chrome" };
    expect(importTransition(looking, { type: "looked", run: 1, found: { status: "refused" } })).toEqual(IMPORT_IDLE);
    expect(importTransition(looking, { type: "looked", run: 1, found: { status: "blocked", reason: "appBound" } })).toEqual({ step: "blocked", browser: "chrome", reason: "appBound" });
  });
});
