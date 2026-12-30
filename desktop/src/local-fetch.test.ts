/** Model downloads over several connections, through `local-core.ts` and a real server on loopback: what it was asked, and the file that is left. */

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLocalCore } from "./local-core";
import type { DownloadState } from "./local-download-machine";

/** Large enough for pieces, and different everywhere, so that a piece in the wrong place shows. */
const SIZE = 70_000_001;
const bytes = (seed: number, size = SIZE) => {
  const b = Buffer.alloc(size);
  for (let i = 0; i + 4 <= size; i += 4) b.writeUInt32LE((i ^ seed) >>> 0, i);
  return b;
};
const FILE = bytes(0);
const OTHER = bytes(0xffff);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

type Handler = (req: IncomingMessage, res: ServerResponse, range: [number, number] | null) => void;
let server: Server, data: string, states: DownloadState[], ranges: string[], open: number, most: number;
let answer: Handler;

/** The part of `file` asked for, as a server with ranges sends it. */
function part(res: ServerResponse, range: [number, number], file = FILE, etag = '"one"') {
  const [from, to] = range;
  res.writeHead(206, { "content-range": `bytes ${from}-${to}/${file.length}`, "content-length": to - from + 1, etag });
  return res.end(file.subarray(from, to + 1));
}
const whole = (res: ServerResponse, file = FILE) => res.writeHead(200, { "content-length": file.length, etag: '"one"' }).end(file);
/** Sends the start of a part, and then nothing more. */
const begin = (res: ServerResponse, [from, to]: [number, number], length: number) => {
  res.writeHead(206, { "content-range": `bytes ${from}-${to}/${SIZE}`, "content-length": to - from + 1, etag: '"one"' });
  res.write(FILE.subarray(from, from + length));
};
/** Whether this is a piece of the file, not the one byte asked for first. */
const isPiece = (range: [number, number] | null): range is [number, number] => !!range && range[1] > 0;

beforeEach(async () => {
  data = mkdtempSync(path.join(os.tmpdir(), "ngtr-fetch-"));
  [states, ranges, open, most] = [[], [], 0, 0];
  answer = (_req, res, range) => (range ? part(res, range) : whole(res));
  server = createServer((req, res) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
    ranges.push(m ? `${m[1]}-${m[2]}` : "all");
    most = Math.max(most, ++open);
    res.on("close", () => open--);
    answer(req, res, m ? [Number(m[1]), Number(m[2])] : null);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const real = globalThis.fetch;
  // Hugging Face's file list, and its file from the server here.
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    const at = new URL(url);
    if (at.pathname.includes("/tree/main")) return Response.json([{ type: "file", path: "Big-Q4_K_M.gguf", size: 130, lfs: { size: SIZE } }]);
    if (at.pathname.startsWith("/api/")) return Response.json({ id: "org/Big-GGUF", gated: false });
    return real(`http://127.0.0.1:${port}${at.pathname}`, init);
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(data, { recursive: true, force: true });
});

const core = () =>
  createLocalCore({ dataDir: () => data, locale: "en", llamaServer: () => null, engines: null, mlx: null, changed: () => undefined, progress: (d) => states.push(d), askTooBig: async () => true });
const models = "models";
const saved = () => readFileSync(path.join(data, models, "Big-Q4_K_M.gguf"));
const nothingLeft = () => expect(readdirSync(path.join(data, models))).toEqual([]);
const error = () => {
  const last = states.at(-1)!;
  return last.status === "failed" ? last.error : last.status;
};
const get = (c = core()) => c.startDownload({ repo: "org/Big-GGUF" });

describe("a large model file", () => {
  it("comes in pieces over four connections, each byte once, in its place", async () => {
    // Every piece waits until all four are asked for, so it only ends if they are fetched at once.
    const waiting: (() => void)[] = [];
    answer = (_req, res, range) => {
      if (!isPiece(range)) return void part(res, range!);
      waiting.push(() => part(res, range));
      if (waiting.length === 4) for (const go of waiting) go();
    };
    expect(await get()).not.toBeNull();
    expect(sha(saved())).toBe(sha(FILE));
    expect(readdirSync(path.join(data, models))).toEqual(["Big-Q4_K_M.gguf"]);
    expect(most).toBe(4);
    const pieces = ranges.slice(1).map((r) => r.split("-").map(Number)).sort((a, b) => a[0] - b[0]);
    expect(ranges[0]).toBe("0-0");
    expect(pieces.map((p) => p[0])).toEqual([0, ...pieces.slice(0, -1).map((p) => p[1] + 1)]);
    expect(pieces.at(-1)![1]).toBe(SIZE - 1);
    const done = states.flatMap((s) => (s.status === "downloading" ? [s.done] : []));
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(done.at(-1)).toBeGreaterThan(0);
  });

  const other = (how: Record<string, string>): Handler => (_req, res, range) =>
    range ? res.writeHead(206, { "content-range": `bytes ${range[0]}-${range[1]}/${SIZE}`, "content-length": range[1] - range[0] + 1, ...how }).end(FILE.subarray(range[0], range[1] + 1)) : whole(res);
  it.each<[string, Handler]>([
    ["ignores the range", (_req, res) => whole(res)],
    ["refuses ranges", (_req, res, range) => (range ? res.writeHead(416).end() : whole(res))],
    ["sends another range", other({ "content-range": `bytes 5-5/${SIZE}` })],
    ["has a file of another size", other({ "content-range": `bytes 0-0/${SIZE + 1}` })],
    ["has no ETag", other({})],
    ["has only a weak ETag", other({ etag: 'W/"one"' })],
  ])("comes in one request from a server that %s", async (_what, how) => {
    answer = how;
    expect(await get()).not.toBeNull();
    expect(ranges).toEqual(["0-0", "all"]);
    expect(sha(saved())).toBe(sha(FILE));
  });

  it.each<[string, (res: ServerResponse, range: [number, number]) => void]>([
    ["has another ETag", (res, range) => part(res, range, OTHER, '"two"')],
    ["comes as the whole file", (res) => whole(res, OTHER)],
  ])("starts over in one request when a later piece %s, never mixing two files", async (_what, how) => {
    answer = (_req, res, range) => (!range ? whole(res, OTHER) : range[0] === 0 ? part(res, range) : how(res, range));
    expect(await get()).not.toBeNull();
    expect(ranges.at(-1)).toBe("all");
    expect(sha(saved())).toBe(sha(OTHER));
  });

  it("shows the progress from the beginning again when it starts over", async () => {
    let after = 0;
    answer = (_req, res, range) => {
      // The first piece is here before the others turn out to be of another file.
      if (range) return void (range[0] === 0 ? part(res, range) : setTimeout(() => part(res, range, OTHER, '"two"'), 300));
      res.writeHead(200, { "content-length": SIZE }).write(OTHER.subarray(0, 1000));
      // Progress is said every 400 ms at most.
      setTimeout(() => {
        after = states.length;
        res.end(OTHER.subarray(1000));
      }, 600);
    };
    expect(await get()).not.toBeNull();
    expect(states[after]).toMatchObject({ status: "downloading", done: expect.any(Number) });
    expect((states[after] as { done: number }).done).toBeLessThan(10_000_000);
  });

  it("goes on with a piece that broke off, from where it stopped", async () => {
    let broken = 0;
    answer = (_req, res, range) => {
      if (!isPiece(range) || range[0] === 0 || broken) return void part(res, range!);
      broken = range[0];
      begin(res, range, 1_000_000);
      setTimeout(() => res.destroy(), 100);
    };
    expect(await get()).not.toBeNull();
    expect(sha(saved())).toBe(sha(FILE));
    const again = ranges.map((r) => Number(r.split("-")[0])).filter((from) => from > broken && from <= broken + 1_000_000);
    expect(again).toHaveLength(1);
  });

  it("asks again for a piece whose connection stands still while the others go on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let still = false;
    answer = (_req, res, range) => {
      if (!isPiece(range) || still) return void part(res, range!);
      still = true;
      begin(res, range, 10);
    };
    const id = get();
    await vi.waitFor(() => expect(ranges).toHaveLength(5));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await id).not.toBeNull();
    expect(sha(saved())).toBe(sha(FILE));
  });

  it("ends after a minute without any data, and leaves nothing", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    answer = (_req, res, range) => (isPiece(range) ? undefined : part(res, range!));
    const id = get();
    await vi.waitFor(() => expect(ranges).toHaveLength(5));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await id).toBeNull();
    expect(error()).toMatch(/The download stopped/);
    nothingLeft();
  });

  it("fails with what the server says when a piece can't be had any more, and leaves nothing", async () => {
    answer = (_req, res, range) => (isPiece(range) && range[0] > 0 ? res.writeHead(403).end() : part(res, range!));
    expect(await get()).toBeNull();
    expect(error()).toMatch(/accept its terms/);
    nothingLeft();
  });

  it("says that Hugging Face can't be reached when the network stays away", async () => {
    answer = (_req, res, range) => (isPiece(range) ? res.destroy() : part(res, range!));
    expect(await get()).toBeNull();
    expect(error()).toMatch(/Couldn't reach Hugging Face/);
    nothingLeft();
  }, 15_000);

  it("ends every connection on Cancel, and leaves nothing", async () => {
    answer = (_req, res, range) => (isPiece(range) ? begin(res, range, 1_000_000) : part(res, range!));
    const c = core();
    const id = get(c);
    await vi.waitFor(() => expect(open).toBe(4));
    expect(existsSync(path.join(data, models, "Big-Q4_K_M.gguf.part"))).toBe(true);
    c.cancelDownload();
    expect(await id).toBeNull();
    expect(states.at(-1)).toEqual({ status: "idle" });
    await vi.waitFor(() => expect(open).toBe(0));
    nothingLeft();
  });
});
