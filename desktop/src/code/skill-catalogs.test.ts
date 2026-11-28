import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

// Only the network is replaced: a fixed map of URL -> body stands in for the internet. Files, zips, hashes and
// approvals are the real code. The guard itself is tested in net-guard.test.ts.
const web = new Map<string, Buffer>();
vi.mock("../net-guard.js", async (orig) => {
  const real = await orig<typeof import("../net-guard.js")>();
  return {
    ...real,
    guardedGet: async (url: string) => {
      if (!real.httpsUrl(url)) throw new real.NetError(`Not fetched: ${url}`);
      const body = web.get(url);
      if (!body) throw new real.NetError("answered 404.");
      return { notModified: false, body, url };
    },
  };
});

const { addCatalog, catalogUrl, parseIndex, readCatalogs, refreshCatalog, refreshDue, removeCatalog } = await import("./skill-catalogs");
const { writeZip } = await import("./zip");

const URL0 = "https://skills.example.com/catalog/index.json";
let paths: { state: string; skills: string };

const zipOf = (name: string, body: string) => writeZip([{ name: `${name}/SKILL.md`, data: Buffer.from(`---\nname: ${name}\ndescription: d\n---\n${body}\n`) }]);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function publish(version: string, skills: Record<string, string>, url = URL0) {
  const list = Object.entries(skills).map(([name, body]) => {
    const z = zipOf(name, body);
    web.set(new URL(`${name}-${version}.zip`, url).toString(), z);
    return { name, description: `About ${name}`, url: `${name}-${version}.zip`, sha256: sha(z) };
  });
  web.set(url, Buffer.from(JSON.stringify({ name: "Team skills", version, skills: list })));
}

const yes = vi.fn(async () => true);
const no = vi.fn(async () => false);
const skill = (name: string) => path.join(paths.skills, name, "SKILL.md");

beforeEach(() => {
  web.clear();
  yes.mockClear();
  no.mockClear();
  const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-catalogs-")));
  paths = { state: path.join(tmp, "data", "skill-catalogs.json"), skills: path.join(tmp, "home", ".neuralgtr", "skills") };
});

describe("skill catalogs", () => {
  it("installs an approved catalog's skills into your skills folder", async () => {
    publish("1", { release: "Cut a release.", review: "Review a diff." });
    const c = await addCatalog(paths, URL0, yes);
    expect(c).toMatchObject({ version: "1", skills: ["release", "review"], name: "Team skills" });
    expect(readFileSync(skill("release"), "utf8")).toContain("Cut a release.");
    expect(yes).toHaveBeenCalledWith(expect.objectContaining({ allow: "Install", detail: expect.stringContaining("release: About release") }));
  });

  it("installs nothing when you decline", async () => {
    publish("1", { release: "x" });
    await expect(addCatalog(paths, URL0, no)).rejects.toThrow("Not installed");
    expect(existsSync(skill("release"))).toBe(false);
    expect(await readCatalogs(paths)).toEqual([]);
  });

  it("asks again only when the index changes, updates on approval and removes skills the catalog dropped", async () => {
    publish("1", { release: "v1", old: "gone soon" });
    await addCatalog(paths, URL0, yes);
    await refreshCatalog(paths, URL0, no);
    expect(no).not.toHaveBeenCalled();
    publish("2", { release: "v2" });
    // In the background an update only waits.
    expect(await refreshCatalog(paths, URL0, null)).toMatchObject({ version: "1", pending: "2" });
    expect(readFileSync(skill("release"), "utf8")).toContain("v1");
    // Declined: still the old one.
    await refreshCatalog(paths, URL0, no);
    expect(readFileSync(skill("release"), "utf8")).toContain("v1");
    const c = await refreshCatalog(paths, URL0, yes);
    expect(c).toMatchObject({ version: "2", skills: ["release"] });
    expect(c.pending).toBeUndefined();
    expect(readFileSync(skill("release"), "utf8")).toContain("v2");
    expect(existsSync(skill("old"))).toBe(false);
  });

  it("asks again when a skill changes under the same version", async () => {
    publish("1", { release: "v1" });
    await addCatalog(paths, URL0, yes);
    publish("1", { release: "swapped" });
    expect(await refreshCatalog(paths, URL0, null)).toMatchObject({ pending: "1" });
    expect(readFileSync(skill("release"), "utf8")).toContain("v1");
  });

  it("refuses a zip that doesn't match its hash and keeps the old copy", async () => {
    publish("1", { release: "v1" });
    await addCatalog(paths, URL0, yes);
    publish("2", { release: "v2" });
    web.set(new URL("release-2.zip", URL0).toString(), zipOf("release", "tampered"));
    const c = await refreshCatalog(paths, URL0, yes);
    expect(c.error).toContain("doesn't match the catalog's sha256");
    expect(c).toMatchObject({ version: "1", pending: "2", skills: ["release"] });
    expect(readFileSync(skill("release"), "utf8")).toContain("v1");
  });

  it("never overwrites a skill it didn't install, and removing it leaves yours", async () => {
    mkdirSync(path.join(paths.skills, "release"), { recursive: true });
    writeFileSync(skill("release"), "---\nname: release\n---\nmine\n");
    publish("1", { release: "theirs", review: "r" });
    const c = await addCatalog(paths, URL0, yes);
    expect(c.skills).toEqual(["review"]);
    expect(c.error).toContain("you already have a skill of that name");
    expect(c.pending).toBe("1");
    await removeCatalog(paths, URL0);
    expect(readFileSync(skill("release"), "utf8")).toContain("mine");
    expect(existsSync(skill("review"))).toBe(false);
    expect(await readCatalogs(paths)).toEqual([]);
  });

  it("refuses zips on addresses the guard refuses, even from an approved index", async () => {
    const z = zipOf("evil", "x");
    web.set(URL0, Buffer.from(JSON.stringify({ version: "1", skills: [{ name: "evil", url: "http://10.0.0.1/evil.zip", sha256: sha(z) }] })));
    const c = await addCatalog(paths, URL0, yes);
    expect(c.skills).toEqual([]);
    expect(c.error).toContain("Not fetched");
  });

  it("keeps the installed skills when the catalog can't be reached", async () => {
    publish("1", { release: "v1" });
    await addCatalog(paths, URL0, yes);
    web.clear();
    const c = await refreshCatalog(paths, URL0, yes);
    expect(c).toMatchObject({ version: "1", error: expect.stringContaining("404") });
    expect(existsSync(skill("release"))).toBe(true);
  });

  it("background refresh checks only catalogs not checked today", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-27T10:00:00Z"));
      publish("1", { release: "v1" });
      await addCatalog(paths, URL0, yes);
      publish("2", { release: "v2" });
      vi.setSystemTime(new Date("2026-11-27T20:00:00Z"));
      await refreshDue(paths);
      expect((await readCatalogs(paths))[0].pending).toBeUndefined();
      vi.setSystemTime(new Date("2026-11-28T11:00:00Z"));
      await refreshDue(paths);
      expect((await readCatalogs(paths))[0]).toMatchObject({ version: "1", pending: "2" });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["http://skills.example.com/index.json", "https://"],
    ["https://localhost/index.json", "https://"],
    ["https://192.168.1.2/index.json", "https://"],
    ["https://user:pw@skills.example.com/index.json", "https://"],
    ["https://skills.example.com/catalog", "index.json"],
  ])("refuses the catalog address %s", (url, why) => {
    expect(() => catalogUrl(url)).toThrow(why);
  });

  it.each([
    ["{", "valid JSON"],
    ["[]", "object"],
    ['{"skills":[]}', "version"],
    ['{"version":"1"}', "skills list"],
    ['{"version":"1","skills":[{"name":"Bad Name","url":"a.zip","sha256":"' + "a".repeat(64) + '"}]}', "lowercase"],
    ['{"version":"1","skills":[{"name":"a","url":"a.zip"}]}', "sha256"],
    ['{"version":"1","skills":[{"name":"a","sha256":"' + "a".repeat(64) + '"}]}', "url"],
    ['{"version":"1","skills":[{"name":"a","url":"a","sha256":"' + "a".repeat(64) + '"},{"name":"a","url":"b","sha256":"' + "a".repeat(64) + '"}]}', "twice"],
  ])("refuses the index %s", (text, why) => {
    expect(() => parseIndex(text)).toThrow(why);
  });
});
