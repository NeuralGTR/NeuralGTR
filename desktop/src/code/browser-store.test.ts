import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ folder: "" }));
vi.mock("../app-host/system.js", () => ({ app: { getPath: () => h.folder } }));
vi.mock("../keychain.js", () => ({ keychainAvailable: () => false, readSealed: async () => null, writeSealed: async () => undefined }));

import { allowAlways, searchEngine, setSearchEngine } from "./browser-store.js";

beforeEach(() => void (h.folder = mkdtempSync(path.join(os.tmpdir(), "ngtr-browser-"))));
afterEach(() => rmSync(h.folder, { recursive: true, force: true }));
const saved = (text: string) => writeFileSync(path.join(h.folder, "browser.json"), text);

it("searches with Google until another engine is chosen", () => {
  expect(searchEngine()).toBe("google");
  setSearchEngine("brave");
  expect(searchEngine()).toBe("brave");
});

it("keeps what was saved before Google came first", () => {
  saved(JSON.stringify({ engine: "duckduckgo", sites: {} }));
  allowAlways("p", "https://a.test");
  expect(searchEngine()).toBe("duckduckgo");
});

it("goes back to the first one when the file is unreadable or names an engine there isn't", () => {
  for (const text of ["{", JSON.stringify({ engine: "constructor" })]) {
    saved(text);
    expect(searchEngine()).toBe("google");
  }
});
