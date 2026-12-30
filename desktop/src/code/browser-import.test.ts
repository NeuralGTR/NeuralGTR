import { createCipheriv, createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Session } from "../app-host/system";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Made-up profiles in a temporary home, and a stand-in for the keychain: this computer's own browsers are never read.
const h = vi.hoisted(() => ({ home: "", data: "", answers: [] as number[], asked: [] as string[], keychain: [] as string[][], secret: "made-up" as string | null }));
vi.mock("node:os", async (real) => {
  const o = (await real<{ default: typeof import("node:os") }>()).default;
  return { default: { ...o, homedir: () => h.home } };
});
vi.mock("node:child_process", async (real) => ({
  ...(await real<typeof import("node:child_process")>()),
  execFile: (file: string, args: string[], _o: unknown, done: (e: Error | null, out: string) => void) => {
    h.keychain.push([file, ...args]);
    if (h.secret === null) done(new Error("refused"), "");
    else done(null, `${h.secret}\n`);
  },
}));
vi.mock("../app-host/system", () => ({ app: { getPath: () => h.data } }));
vi.mock("../app-locale.js", () => ({ appLocale: () => "en" }));
vi.mock("./browser-dialogs.js", () => ({
  plain: (s: string) => s,
  askNative: async (o: { message: string; detail: string }) => {
    h.asked.push(`${o.message}\n${o.detail}`);
    return h.answers.shift() ?? 1;
  },
}));

import { chromiumKey } from "./browser-import-rules.js";
import { importCookies, importSources, lookForImport } from "./browser-import.js";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
const platform = process.platform;
const set = vi.fn<(c: { url: string; name: string; value: string }) => Promise<void>>(async () => undefined);
const session = { cookies: { set, flushStore: async () => undefined } } as unknown as Session;
const SECRET = "value-nobody-may-see";
const later = Math.floor(Date.now() / 1000) + 9e6;

function firefox() {
  const root = path.join(h.home, "Library/Application Support/Firefox");
  mkdirSync(path.join(root, "Profiles/a"), { recursive: true });
  writeFileSync(path.join(root, "profiles.ini"), "[Profile0]\nName=mine\nIsRelative=1\nPath=Profiles/a\n");
  const db = new DatabaseSync(path.join(root, "Profiles/a/cookies.sqlite"));
  db.exec("CREATE TABLE moz_cookies (host, name, value, path, expiry, isSecure, isHttpOnly, sameSite, originAttributes)");
  const add = db.prepare("INSERT INTO moz_cookies VALUES (?, ?, ?, '/', ?, 1, 1, 1, ?)");
  add.run(".a.test", "sid", SECRET, later, "");
  add.run(".a.test", "old", SECRET, 5, "");
  add.run(".a.test", "container", SECRET, later, "^userContextId=2");
  add.run(".b.test", "sid", SECRET, later, "");
  db.close();
}

function chrome(version: string) {
  const root = path.join(h.home, "Library/Application Support/Google/Chrome");
  mkdirSync(path.join(root, "Default/Network"), { recursive: true });
  writeFileSync(path.join(root, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Work" } } } }));
  const db = new DatabaseSync(path.join(root, "Default/Network/Cookies"));
  db.exec("CREATE TABLE meta (key, value); INSERT INTO meta VALUES ('version', '24'); CREATE TABLE cookies (host_key, name, value, encrypted_value, path, has_expires, expires_utc, is_secure, is_httponly, samesite, top_frame_site_key)");
  const c = createCipheriv("aes-128-cbc", chromiumKey("made-up", "darwin"), Buffer.alloc(16, " "));
  const sealed = Buffer.concat([Buffer.from(version), c.update(Buffer.concat([createHash("sha256").update(".a.test").digest(), Buffer.from(SECRET)])), c.final()]);
  const add = db.prepare("INSERT INTO cookies VALUES (?, ?, '', ?, '/', 0, 0, 1, 1, 1, ?)");
  add.run(".a.test", "sid", sealed, "");
  add.run(".a.test", "inside", sealed, "https://other.test");
  db.close();
}

beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "darwin" });
  h.home = mkdtempSync(path.join(os.tmpdir(), "ngtr-home-"));
  h.data = path.join(h.home, "app");
  mkdirSync(h.data);
  Object.assign(h, { answers: [], asked: [], keychain: [], secret: "made-up" });
  set.mockClear();
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: platform });
  rmSync(h.home, { recursive: true, force: true });
});

describe("importing sign-ins", () => {
  it("lists the browsers here without reading them", async () => {
    firefox();
    expect((await importSources()).map((s) => s.id)).toEqual(["firefox", "safari"]);
    expect(h.asked).toEqual([]);
  });

  it("asks before looking, and shows names only", async () => {
    firefox();
    expect(await lookForImport("firefox")).toEqual({ status: "refused" });
    h.answers = [0];
    const look = await lookForImport("firefox");
    expect(look).toEqual({ status: "sites", browser: "firefox", profiles: [{ id: "Profiles/a", name: "mine", sites: [{ site: "a.test", cookies: 2 }, { site: "b.test", cookies: 1 }] }] });
    expect(JSON.stringify(look)).not.toContain(SECRET);
    expect(readdirSync(h.data)).toEqual([]);
  });

  it("takes the picked site's live cookies and no other's", async () => {
    firefox();
    h.answers = [0, 0];
    await lookForImport("firefox");
    const done = await importCookies(session, "firefox", "Profiles/a", ["a.test"]);
    expect(done).toEqual({ status: "done", imported: 1, skipped: 0 });
    expect(set.mock.calls.map(([c]) => [c.url, c.name])).toEqual([["https://a.test/", "sid"]]);
    expect(h.asked[1]).toContain("a.test");
    expect(JSON.stringify(done) + h.asked.join()).not.toContain(SECRET);
  });

  it("refuses a site or profile the user wasn't shown, and a no to the second question", async () => {
    firefox();
    expect(await importCookies(session, "edge", "Default", ["a.test"])).toEqual({ status: "refused" });
    h.answers = [0];
    await lookForImport("firefox");
    expect(await importCookies(session, "firefox", "Profiles/a", ["bank.test"])).toEqual({ status: "refused" });
    expect(await importCookies(session, "firefox", "../../x", ["a.test"])).toEqual({ status: "refused" });
    expect(h.asked).toHaveLength(1);
    expect(await importCookies(session, "firefox", "Profiles/a", ["a.test"])).toEqual({ status: "refused" });
    expect(h.asked).toHaveLength(2);
    expect(set).not.toHaveBeenCalled();
  });

  it("opens Chrome's with the key the keychain gives, asked for only at the import", async () => {
    chrome("v10");
    h.answers = [0, 0];
    expect(await lookForImport("chrome")).toMatchObject({ status: "sites", profiles: [{ id: "Default", name: "Work" }] });
    expect(h.keychain).toEqual([]);
    expect(await importCookies(session, "chrome", "Default", ["a.test"])).toEqual({ status: "done", imported: 1, skipped: 0 });
    expect(h.keychain).toHaveLength(1);
    expect(set.mock.calls[0][0]).toMatchObject({ name: "sid", value: SECRET });
  });

  it("stops when the user refuses the keychain", async () => {
    chrome("v10");
    h.answers = [0, 0];
    h.secret = null;
    await lookForImport("chrome");
    expect(await importCookies(session, "chrome", "Default", ["a.test"])).toEqual({ status: "blocked", reason: "keychain" });
    expect(set).not.toHaveBeenCalled();
  });

  it("leaves app-bound cookies alone, without asking for a key", async () => {
    chrome("v20");
    h.answers = [0, 0];
    await lookForImport("chrome");
    expect(await importCookies(session, "chrome", "Default", ["a.test"])).toEqual({ status: "blocked", reason: "appBound" });
    expect(h.keychain).toEqual([]);
  });

  it("says a database it can't read is unreadable", async () => {
    firefox();
    writeFileSync(path.join(h.home, "Library/Application Support/Firefox/Profiles/a/cookies.sqlite"), "not a database, only words that go on for a while");
    h.answers = [0];
    expect(await lookForImport("firefox")).toEqual({ status: "blocked", reason: "unreadable" });
    expect(readdirSync(h.data)).toEqual([]);
  });
});
