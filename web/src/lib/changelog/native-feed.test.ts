import { afterEach, describe, expect, it, vi } from "vitest";

import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

/**
 * Contracts of the desktop app's update feed (docs/product/desktop-core.md#the-served-feed), asked through its route with
 * GitHub's own reply: nothing without a release that has it, never a pre-release, and never an answer that isn't its release's own.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: () => undefined, cacheTag: () => undefined }));
vi.mock("next/server", async (all) => ({ ...(await all<object>()), connection: async () => undefined }));

const APP = { path: "/updates/app/latest.json", ...(await import("@/app/updates/app/latest.json/route")), file: "NeuralGTR-latest.json", product: "neuralgtr" };
/** What 0.7.0 was built with, and all it understands. */
const BEFORE = { path: "/updates/native/latest.json", ...(await import("@/app/updates/native/latest.json/route")), file: "NeuralGTR-Native-latest.json", product: "neuralgtr-native" };

type Reply = { tag_name: string; draft?: boolean; prerelease?: boolean; published_at?: string; assets: object[] };
const at = (tag: string, name: string) => `https://github.com/NeuralGTR/NeuralGTR/releases/download/${tag}/${name}`;
const b64 = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64");

/** What the app gets of that file. */
const given = (file: string, published: string) => JSON.stringify({ ...(JSON.parse(file) as object), publishedAt: Date.parse(published) / 1000 });
afterEach(() => vi.unstubAllGlobals());

describe.each([APP, BEFORE])("GET $path", ({ GET, file: FILE, product }) => {
  /** What release.mjs signs; the server can't tell a good signature, the app does. */
  const answer = (tag: string, change: object = {}) => {
    const zip = `NeuralGTR-${tag.slice(1)}-macos-aarch64.zip`;
    const signed = { product, version: tag.slice(1), files: { "macos-aarch64": { url: at(tag, zip), size: 1, sha256: "0" } }, ...change };
    return JSON.stringify({ signed: b64(signed), signatures: [b64("made up")] });
  };
  const native = (tag: string, more: object = {}): Reply => ({
    ...(RELEASES_REPLY as unknown as Reply[])[0],
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: "2027-01-02T00:00:00Z",
    assets: [FILE, `NeuralGTR-${tag.slice(1)}-macos-aarch64.zip`].map((name) => ({ name, state: "uploaded", browser_download_url: at(tag, name) })),
    ...more,
  });

  /** Asks the feed while GitHub has these releases and these files. */
  async function ask(releases: unknown, files: Record<string, string> = {}, status = 200) {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.startsWith("https://api.github.com/")) return Response.json(releases, { status });
      return url in files ? new Response(files[url]) : new Response("", { status: 404 });
    });
    const res = await GET();
    return { status: res.status, text: await res.text(), cache: res.headers.get("cache-control") };
  }

  it("has nothing while no release has the answer", async () => {
    expect((await ask(RELEASES_REPLY)).status).toBe(404);
    expect((await ask([])).status).toBe(404);
  });

  it("gives the release's own signed answer as it is, with when the release was published", async () => {
    const said = answer("v0.7.0");
    expect(await ask([native("v0.7.0")], { [at("v0.7.0", FILE)]: said })).toMatchObject({ status: 200, text: given(said, "2027-01-02T00:00:00Z") });
  });

  it("passes over drafts, pre-releases, other tags and later releases without it", async () => {
    const later = { published_at: "2027-02-01T00:00:00Z" };
    const files = Object.fromEntries(["v0.7.0", "v0.8.0", "v0.8.0-beta.1", "native-v0.8.0"].map((t) => [at(t, FILE), answer(t)]));
    const others = [native("v0.8.0", { ...later, draft: true }), native("v0.8.0-beta.1", later), native("v0.8.0", { ...later, prerelease: true }), native("native-v0.8.0", later), native("v0.9.0", { ...later, assets: [] })];
    for (const other of others) expect((await ask([other, native("v0.7.0")], files)).text).toBe(given(files[at("v0.7.0", FILE)], "2027-01-02T00:00:00Z"));
    expect((await ask([native("v0.8.0", { prerelease: true })], files)).status).toBe(404);
  });

  it("gives no answer of another version, for another app, naming files the release lacks, or that can't be read", async () => {
    const wrong = {
      version: answer("v0.7.0", { version: "0.6.0" }),
      app: answer("v0.7.0", { product: product === APP.product ? BEFORE.product : APP.product }),
      elsewhere: answer("v0.7.0", { files: { "macos-aarch64": { url: "https://example.com/NeuralGTR-0.7.0-macos-aarch64.zip" } } }),
      missing: answer("v0.7.0", { files: { "linux-x86_64": { url: at("v0.7.0", "NeuralGTR-0.7.0-linux-x86_64.AppImage") } } }),
      empty: answer("v0.7.0", { files: {} }),
      unsigned: JSON.stringify({ signed: b64("{}"), signatures: [] }),
      page: "<html>",
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [name, text] of Object.entries(wrong)) expect((await ask([native("v0.7.0")], { [at("v0.7.0", FILE)]: text })).status, name).toBe(404);
    quiet.mockRestore();
  });

  it("says that it can't tell, uncached, when GitHub or the file can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await ask([], {}, 500)).toMatchObject({ status: 503, cache: "no-store" });
    expect(await ask([native("v0.7.0")])).toMatchObject({ status: 503, cache: "no-store" });
    vi.restoreAllMocks();
  });
});

it("gives each version the release in its own words, from the same release", async () => {
  const tag = "v0.7.1";
  const zip = "NeuralGTR-0.7.1-macos-aarch64.zip";
  const files = Object.fromEntries([APP, BEFORE].map((f) => [at(tag, f.file), JSON.stringify({ signed: b64({ product: f.product, version: "0.7.1", files: { a: { url: at(tag, zip) } } }), signatures: ["x"] })]));
  const release = { ...(RELEASES_REPLY as unknown as Reply[])[0], tag_name: tag, draft: false, prerelease: false, assets: [APP.file, BEFORE.file, zip].map((name) => ({ name, state: "uploaded", browser_download_url: at(tag, name) })) };
  vi.stubGlobal("fetch", async (url: string) => (url.startsWith("https://api.github.com/") ? Response.json([release]) : new Response(files[url])));
  for (const f of [APP, BEFORE]) {
    const { signed } = (await (await f.GET()).json()) as { signed: string };
    expect(JSON.parse(Buffer.from(signed, "base64").toString()), f.path).toMatchObject({ product: f.product, version: "0.7.1" });
  }
});
