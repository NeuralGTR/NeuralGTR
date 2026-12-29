import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only the network is replaced: a map of address → body stands in for npm. Archives, hashes, git and files are real.
const web = new Map<string, Buffer>();
vi.mock("../net-guard.js", async (orig) => {
  const real = await orig<typeof import("../net-guard.js")>();
  return {
    ...real,
    guardedGet: async (url: string) => {
      const body = web.get(url);
      if (!body) throw new real.NetError(`${new URL(url).host} answered 404.`);
      return { notModified: false, body, url };
    },
  };
});

const { installPlugin, newestPlugin, parseRequest, removePlugin, updatePlugin } = await import("./plugin-install");
const { loadPlugins } = await import("./plugins");
const { tgz } = await import("../test/tgz");
type Question = Parameters<import("./plugin-install").Ask>[0];

let home: string;
let asked: Question[];
let answer = true;
const ask = async (q: Question) => (asked.push(q), answer);
const plugins = () => path.join(home, ".neuralgtr", "plugins");
const temp: string[] = [];
const folder = () => {
  const d = mkdtempSync(path.join(os.tmpdir(), "ngtr-install-"));
  temp.push(d);
  return d;
};
beforeEach(() => {
  home = folder();
  asked = [];
  answer = true;
  web.clear();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const manifest = (more: object = {}) => JSON.stringify({ name: "Night", ...more });
const integrityOf = (b: Buffer) => `sha512-${createHash("sha512").update(b).digest("base64")}`;

/** Puts a version of a package on the stand-in registry, as its newest. */
function publish(name: string, version: string, files: Record<string, string>, change: { integrity?: string; tarball?: string; name?: string } = {}) {
  const archive = tgz(Object.fromEntries(Object.entries(files).map(([n, t]) => [`package/${n}`, t])));
  const tarball = change.tarball ?? `https://registry.npmjs.org/${name}/-/x-${version}.tgz`;
  web.set(tarball, archive);
  const doc = Buffer.from(JSON.stringify({ name: change.name ?? name, version, dist: { integrity: change.integrity ?? integrityOf(archive), tarball } }));
  for (const v of [version, "latest"]) web.set(`https://registry.npmjs.org/${name.replace("/", "%2f")}/${v}`, doc);
}

describe("parseRequest", () => {
  it.each([
    ["night-plugin", { kind: "npm", name: "night-plugin" }],
    [" @team/night@1.2.3-beta.1 ", { kind: "npm", name: "@team/night", version: "1.2.3-beta.1" }],
    ["npm:night@latest", { kind: "npm", name: "night" }],
    ["https://www.npmjs.com/package/@team/night/v/1.0.0", { kind: "npm", name: "@team/night", version: "1.0.0" }],
    ["team/night", { kind: "git", url: "https://github.com/team/night.git" }],
    ["team/night.git#v1.0", { kind: "git", url: "https://github.com/team/night.git", ref: "v1.0" }],
    ["git+https://git.example.com/team/night.git#main", { kind: "git", url: "https://git.example.com/team/night.git", ref: "main" }],
  ])("reads %s", (text, want) => expect(parseRequest(text)).toEqual(want));

  it.each(["", "night@^1.0.0", "night@>1", "Night Plugin", "../night", "/etc", "file:///etc", "http://git.example.com/a.git", "ssh://git@example.com/a.git", "git@github.com:a/b.git", "https://user:secret@git.example.com/a.git", "--upload-pack=x/y", "team/night#--output=x", "team/night#a..b", "team/night#a#b"])(
    "refuses %j",
    (text) => expect(() => parseRequest(text)).toThrow(),
  );
});

describe("from npm", () => {
  it("installs the exact version, keeping only plugin.json and the files it names, and never runs a script", async () => {
    publish("@team/night", "1.2.3", {
      "plugin.json": manifest({ hooks: "hooks.js", slots: [{ slot: "panel", id: "notes", title: "Notes", file: "notes.html" }] }),
      "hooks.js": "function turnEnd() {}",
      "notes.html": "<p>Notes</p>",
      "package.json": JSON.stringify({ name: "@team/night", scripts: { postinstall: `touch ${path.join(home, "ran")}` } }),
      "other.js": "//",
    });
    const r = await installPlugin("@team/night", ask, home);
    const [p] = await loadPlugins(null, home);
    expect(r).toEqual({ id: "user:team-night", hash: p.hash });
    expect(p.source).toEqual({ kind: "npm", name: "@team/night", version: "1.2.3", integrity: expect.stringMatching(/^sha512-/) });
    expect(readdirSync(p.dir).sort()).toEqual([".source.json", "hooks.js", "notes.html", "plugin.json"]);
    expect(existsSync(path.join(home, "ran"))).toBe(false);
    // The question said what it is before anything was written.
    expect(asked).toEqual([{ action: "install", name: "Night", version: "1.2.3", before: "", summary: expect.stringContaining("turnEnd"), source: expect.stringContaining("@team/night@1.2.3\nsha512-") }]);
    expect(asked[0].summary).toContain("Notes");
  });

  it("writes nothing when the user says no", async () => {
    publish("night", "1.0.0", { "plugin.json": manifest() });
    answer = false;
    expect(await installPlugin("night", ask, home)).toBeNull();
    expect(existsSync(plugins())).toBe(false);
  });

  it.each<[string, () => void, RegExp]>([
    ["an archive that doesn't match its hash", () => publish("night", "1.0.0", { "plugin.json": manifest() }, { integrity: integrityOf(Buffer.from("other")) }), /doesn't match/],
    ["a package without a SHA-512 hash", () => publish("night", "1.0.0", { "plugin.json": manifest() }, { integrity: "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=" }), /SHA-512/],
    ["an archive on another site", () => publish("night", "1.0.0", { "plugin.json": manifest() }, { tarball: "https://evil.example.com/x.tgz" }), /can't be used/],
    ["an answer about another package", () => publish("night", "1.0.0", { "plugin.json": manifest() }, { name: "day" }), /can't be used/],
    ["a package that isn't a plugin", () => publish("night", "1.0.0", { "index.js": "" }), /plugin\.json/],
    ["a plugin.json with a key the app doesn't know", () => publish("night", "1.0.0", { "plugin.json": manifest({ postinstall: "x" }) }), /unknown key/],
    ["a named file that is missing", () => publish("night", "1.0.0", { "plugin.json": manifest({ hooks: "hooks.js" }) }), /isn't in/],
    ["a package that doesn't exist", () => {}, /no package night/],
  ])("refuses %s, without asking", async (_, setUp, why) => {
    setUp();
    await expect(installPlugin("night", ask, home)).rejects.toThrow(why);
    expect(asked).toEqual([]);
    expect(existsSync(plugins())).toBe(false);
  });

  it("leaves a plugin the user made in that folder alone", async () => {
    publish("night", "1.0.0", { "plugin.json": manifest() });
    mkdirSync(path.join(plugins(), "night"), { recursive: true });
    writeFileSync(path.join(plugins(), "night", "plugin.json"), manifest({ description: "Mine" }));
    await expect(installPlugin("night", ask, home)).rejects.toThrow(/already there/);
    await expect(removePlugin("user:night", async () => true, home)).rejects.toThrow(/wasn't installed/);
    expect(readFileSync(path.join(plugins(), "night", "plugin.json"), "utf8")).toContain("Mine");
  });

  it("refuses a second install while the first waits for its answer", async () => {
    publish("night", "1.0.0", { "plugin.json": manifest() });
    let yes!: (v: boolean) => void;
    const first = installPlugin("night", () => new Promise((r) => (yes = r)), home);
    await expect(installPlugin("night", ask, home)).rejects.toThrow(/Another plugin/);
    await vi.waitFor(() => expect(yes).toBeTypeOf("function"));
    yes(true);
    expect(await first).toMatchObject({ id: "user:night" });
  });

  it("updates to a newer version only, asking again, and keeps the old one on a no", async () => {
    publish("night", "1.0.0", { "plugin.json": manifest(), "hooks.js": "" });
    const first = await installPlugin("night", ask, home);
    expect(await newestPlugin("user:night", home)).toBeNull();
    publish("night", "0.9.0", { "plugin.json": manifest() });
    expect(await newestPlugin("user:night", home)).toBeNull();

    publish("night", "1.1.0", { "plugin.json": manifest({ hooks: "hooks.js" }), "hooks.js": "function beforeTool() {}" });
    expect(await newestPlugin("user:night", home)).toBe("1.1.0");
    answer = false;
    expect(await updatePlugin("user:night", ask, home)).toBeNull();
    expect((await loadPlugins(null, home))[0].hash).toBe(first!.hash);
    answer = true;
    const r = await updatePlugin("user:night", ask, home);
    expect(asked.at(-1)).toMatchObject({ action: "update", before: "1.0.0", version: "1.1.0", summary: expect.stringContaining("beforeTool") });
    expect(r!.hash).not.toBe(first!.hash);
    // Nothing is left of the old one, or half written.
    expect(readdirSync(plugins())).toEqual(["night"]);
  });

  it("removes an installed plugin once the user says yes", async () => {
    publish("night", "1.0.0", { "plugin.json": manifest() });
    await installPlugin("night", ask, home);
    expect(await removePlugin("user:night", async () => false, home)).toBe(false);
    expect(await loadPlugins(null, home)).toHaveLength(1);
    expect(await removePlugin("user:night", async () => true, home)).toBe(true);
    expect(readdirSync(plugins())).toEqual([]);
  });
});

// A `git` first on PATH that reads https://git.example.com from a folder; the rest is the real git with our own arguments.
describe.skipIf(process.platform === "win32")("from git", () => {
  const URL0 = "https://git.example.com/team/night.git";
  let repo: string;
  const run = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  const commit = (files: Record<string, string>) => {
    for (const [n, t] of Object.entries(files)) writeFileSync(path.join(repo, n), t);
    run("add", "-A");
    run("commit", "-qm", "x");
    return run("rev-parse", "HEAD");
  };
  beforeEach(() => {
    repo = folder();
    run("init", "-q", "-b", "main");
    run("config", "uploadpack.allowAnySHA1InWant", "true");
    const bin = folder();
    const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    writeFileSync(path.join(bin, "git"), `#!/bin/sh\nexec "${real}" -c "url.file://${repo}.insteadOf=${URL0}" -c protocol.file.allow=always "$@"\n`);
    chmodSync(path.join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
  });

  it("installs the commit a branch is at, follows it on an update, and says when there is nothing new", async () => {
    const one = commit({ "plugin.json": manifest(), "extra.txt": "x" });
    await installPlugin(`${URL0}#main`, ask, home);
    const [p] = await loadPlugins(null, home);
    expect(p.source).toEqual({ kind: "git", url: URL0, commit: one, ref: "main" });
    expect(readdirSync(p.dir).sort()).toEqual([".source.json", "plugin.json"]);
    expect(asked[0].source).toContain(one);
    expect(await newestPlugin(p.id, home)).toBeNull();
    await expect(updatePlugin(p.id, ask, home)).rejects.toThrow(/newest/);

    const two = commit({ "plugin.json": manifest({ description: "Second" }) });
    expect(await newestPlugin(p.id, home)).toBe(two);
    await updatePlugin(p.id, ask, home);
    expect((await loadPlugins(null, home))[0]).toMatchObject({ manifest: { description: "Second" }, source: { commit: two, ref: "main" } });
  });

  it("keeps a plugin asked for at a commit there, and reads an annotated tag's commit", async () => {
    const one = commit({ "plugin.json": manifest() });
    run("tag", "-a", "v1", "-m", "v1");
    commit({ "plugin.json": manifest({ description: "Second" }) });
    await installPlugin(`${URL0}#v1`, ask, home);
    expect((await loadPlugins(null, home))[0].source).toMatchObject({ commit: one, ref: "v1" });
    await installPlugin(`${URL0}#${one}`, ask, home);
    expect(await newestPlugin("user:night", home)).toBeNull();
  });

  it("doesn't take a link for a file, and says when a branch isn't there", async () => {
    writeFileSync(path.join(repo, "plugin.json"), manifest({ hooks: "hooks.js" }));
    symlinkSync("/etc/hosts", path.join(repo, "hooks.js"));
    commit({});
    await expect(installPlugin(URL0, ask, home)).rejects.toThrow(/hooks\.js isn't in/);
    await expect(installPlugin(`${URL0}#nope`, ask, home)).rejects.toThrow(/no branch, tag or commit "nope"/);
    expect(asked).toEqual([]);
  });
});

describe("damaged archives", () => {
  const serve = (archive: Buffer) => {
    publish("night", "1.0.0", {});
    const doc = JSON.parse(web.get("https://registry.npmjs.org/night/latest")!.toString()) as { dist: { tarball: string; integrity: string } };
    web.set(doc.dist.tarball, archive);
    doc.dist.integrity = integrityOf(archive);
    web.set("https://registry.npmjs.org/night/latest", Buffer.from(JSON.stringify(doc)));
  };
  it.each<[string, () => Buffer, RegExp]>([
    ["not an archive", () => Buffer.from("hello"), /damaged or too big/],
    ["one that unpacks to far more than it is", () => gzipSync(Buffer.alloc(60_000_000)), /damaged or too big/],
    ["a header that was changed", () => tgz({ "package/plugin.json": manifest() }, (tar) => tar.write("9", 0)), /damaged/],
    ["the same file twice", () => tgz([["package/plugin.json", manifest()], ["package/plugin.json", manifest({ hooks: "x.js" })]]), /twice/],
  ])("refuses %s", async (_, make, why) => {
    serve(make());
    await expect(installPlugin("night", ask, home)).rejects.toThrow(why);
    expect(asked).toEqual([]);
  });

  it("reads a long name from a pax header", async () => {
    const long = `${"n".repeat(90)}.html`;
    publish("night", "1.0.0", { "plugin.json": manifest({ slots: [{ slot: "panel", id: "p", title: "P", file: long }] }), [long]: "<p>hi</p>" });
    await installPlugin("night", ask, home);
    expect((await loadPlugins(null, home))[0].pages.get(long)).toBe("<p>hi</p>");
  });
});
