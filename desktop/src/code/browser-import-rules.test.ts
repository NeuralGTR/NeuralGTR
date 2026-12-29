import { createCipheriv, createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { belongsTo, browserRoots, chromiumExpires, chromiumKey, decryptChromium, firefoxExpires, firefoxProfiles, groupSites, isBrowserId, parseBinaryCookies, toSet, type FoundCookie } from "./browser-import-rules.js";

const seal = (value: string, key: Buffer, version = "v10", host?: string) => {
  const c = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
  const plain = Buffer.concat([host ? createHash("sha256").update(host).digest() : Buffer.alloc(0), Buffer.from(value)]);
  return Buffer.concat([Buffer.from(version), c.update(plain), c.final()]);
};

/** Safari's file with one page, as Safari writes it. */
const binaryCookies = (cookies: { host: string; name: string; path: string; value: string; flags: number; expires: number }[]) => {
  const records = cookies.map((c) => {
    const strings = [c.host, c.name, c.path, c.value].map((s) => Buffer.from(`${s}\0`));
    const head = Buffer.alloc(56);
    head.writeUInt32LE(56 + strings.reduce((n, s) => n + s.length, 0), 0);
    head.writeUInt32LE(c.flags, 8);
    let at = 56;
    strings.forEach((s, i) => {
      head.writeUInt32LE(at, 16 + i * 4);
      at += s.length;
    });
    head.writeDoubleLE(c.expires, 40);
    return Buffer.concat([head, ...strings]);
  });
  const head = Buffer.alloc(12 + records.length * 4);
  head.writeUInt32BE(0x100, 0);
  head.writeUInt32LE(records.length, 4);
  let at = head.length;
  records.forEach((r, i) => {
    head.writeUInt32LE(at, 8 + i * 4);
    at += r.length;
  });
  const page = Buffer.concat([head, ...records]);
  const file = Buffer.alloc(12);
  file.write("cook", 0, "latin1");
  file.writeUInt32BE(1, 4);
  file.writeUInt32BE(page.length, 8);
  return Buffer.concat([file, page]);
};

describe("Chrome's and Edge's cookies", () => {
  const key = chromiumKey("made-up", "darwin");

  it("reads a value sealed with the browser's key", () => {
    expect(decryptChromium(seal("héllo", key), key, "a.test", 23)).toBe("héllo");
    expect(decryptChromium(seal("x", key, "v11"), key, "a.test", 23)).toBe("x");
  });

  it("from version 24, takes a value only for the host it was sealed for", () => {
    const sealed = seal("secret", key, "v10", ".a.test");
    expect(decryptChromium(sealed, key, ".a.test", 24)).toBe("secret");
    expect(decryptChromium(sealed, key, ".b.test", 24)).toBeNull();
    expect(decryptChromium(seal("short", key), key, ".a.test", 24)).toBeNull();
  });

  it.each([
    ["app-bound values", seal("x", key, "v20"), key],
    ["another key", seal("x".repeat(40), key), chromiumKey("other", "darwin")],
    ["a value cut short", seal("x", key).subarray(0, 10), key],
    ["nothing", Buffer.alloc(0), key],
  ])("gives up on %s", (_what, sealed, k) => expect(decryptChromium(sealed, k, "a.test", 23)).toBeNull());

  it("counts time from 1601, and 0 as the browser session", () => {
    expect(chromiumExpires(11_644_473_600 + 100)).toBe(100);
    expect(chromiumExpires(0)).toBeNull();
  });
});

describe("Firefox", () => {
  it("takes profiles inside its own folder only", () => {
    const ini = "[Install1]\nDefault=Profiles/a\n\n[Profile0]\nName=mine\nIsRelative=1\nPath=Profiles/a\n\n[Profile1]\nName=up\nIsRelative=1\nPath=../../x\n\n[Profile2]\nName=abs\nIsRelative=0\nPath=/etc\n\n[Profile3]\nIsRelative=1\nPath=Profiles/b\n";
    expect(firefoxProfiles(ini)).toEqual([{ name: "mine", dir: "Profiles/a" }, { name: "Profiles/b", dir: "Profiles/b" }]);
  });
  it("reads an expiry in seconds or milliseconds", () => {
    expect(firefoxExpires(1_800_000_000)).toBe(1_800_000_000);
    expect(firefoxExpires(1_800_000_000_123)).toBe(1_800_000_000);
    expect(firefoxExpires(0)).toBeNull();
  });
});

describe("Safari's cookie file", () => {
  const file = binaryCookies([
    { host: ".a.test", name: "sid", path: "/", value: "v1", flags: 5, expires: 100 },
    { host: "b.test", name: "n", path: "/x", value: "", flags: 0, expires: 0 },
  ]);
  it("reads every record", () => {
    expect(parseBinaryCookies(file)).toEqual([
      { host: ".a.test", name: "sid", path: "/", value: "v1", secure: true, httpOnly: true, expires: 978_307_300, sameSite: "unspecified" },
      { host: "b.test", name: "n", path: "/x", value: "", secure: false, httpOnly: false, expires: null, sameSite: "unspecified" },
    ]);
  });
  it("takes nothing from another or a broken file", () => {
    expect(parseBinaryCookies(Buffer.from("hello world, not cookies"))).toBeNull();
    expect(parseBinaryCookies(file.subarray(0, 40))).toBeNull();
    expect(parseBinaryCookies(Buffer.alloc(0))).toBeNull();
  });
});

describe("sites", () => {
  it("groups subdomains under the site and leaves out this computer", () => {
    expect(groupSites([".a.test", "www.a.test", "mail.a.test", "only.b.test", "localhost", "app.localhost", "127.0.0.1", "", "[::1]"])).toEqual([
      { site: "a.test", cookies: 3 },
      { site: "only.b.test", cookies: 1 },
    ]);
  });
  it("matches a site's own hosts and nothing that only ends the same", () => {
    expect(belongsTo(".mail.a.test", "a.test")).toBe(true);
    expect(belongsTo("a.test", "a.test")).toBe(true);
    expect(belongsTo("evila.test", "a.test")).toBe(false);
    expect(belongsTo("a.test.evil.test", "a.test")).toBe(false);
  });
  it("keeps a host-only cookie with its host", () => {
    const c: FoundCookie = { host: "a.test", name: "n", value: "v", path: "/p", secure: true, httpOnly: true, expires: null, sameSite: "lax" };
    expect(toSet(c)).toEqual({ url: "https://a.test/p", name: "n", value: "v", path: "/p", secure: true, httpOnly: true, sameSite: "lax" });
    expect(toSet({ ...c, host: ".a.test", expires: 9 })).toMatchObject({ domain: ".a.test", expirationDate: 9 });
  });
  it("knows only the four browsers, Safari only on a Mac", () => {
    expect(isBrowserId("chrome")).toBe(true);
    expect(isBrowserId("../chrome")).toBe(false);
    expect(browserRoots("safari", "win32", "C:\\u")).toEqual([]);
    expect(browserRoots("chrome", "linux", "/h", {})).toEqual(["/h/.config/google-chrome"]);
  });
});
