import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { pinnedArchive } from "../scripts/pinned-archive.mjs";

const bytes = Buffer.from("what was pinned");
const name = `pinned-archive-test-${process.pid}.bin`;
const cached = path.resolve(import.meta.dirname, "../build/cache", name);
const entry = { file: name, sha256: createHash("sha256").update(bytes).digest("hex") };

let asked = 0;
let server: http.Server;
/** What the server does, in order; the last one again and again. */
let answers: ((res: http.ServerResponse) => void)[];
const whole = (res: http.ServerResponse) => void res.end(bytes);
/** The connection breaks in the middle of the file. */
const broken = (res: http.ServerResponse) => {
  res.writeHead(200, { "content-length": bytes.length });
  res.write(bytes.subarray(0, 4), () => res.destroy());
};

beforeEach(async () => {
  asked = 0;
  server = http.createServer((_req, res) => answers[Math.min(asked++, answers.length - 1)]!(res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  server.close();
  rmSync(cached, { force: true });
});

/** The download, with every wait before a new try over at once. */
async function download() {
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const result = pinnedArchive(at, entry).then(
    (file: string) => ({ file, error: undefined }),
    (error: Error) => ({ file: undefined, error }),
  );
  let over = false;
  void result.then(() => (over = true));
  while (!over) {
    await new Promise((done) => setImmediate(done));
    if (vi.mocked(console.warn).mock.calls.length) await vi.advanceTimersByTimeAsync(30_000);
  }
  return result;
}

test("a download whose connection breaks is tried again", async () => {
  answers = [broken, (res) => res.destroy(), whole];
  expect((await download()).file).toBe(cached);
  expect(readFileSync(cached)).toEqual(bytes);
  expect(asked).toBe(3);
});

test("it gives up when the connection breaks each time, and leaves no file", async () => {
  answers = [broken];
  expect((await download()).error?.cause).toBeDefined();
  expect(asked).toBe(4);
  expect(existsSync(cached)).toBe(false);
});

test("a file with another checksum is refused at once", async () => {
  answers = [(res) => res.end("something else"), whole];
  expect((await download()).error?.message).toContain("is pinned");
  expect(asked).toBe(1);
  expect(existsSync(cached)).toBe(false);
});

test("an answer that is an error isn't asked for again", async () => {
  answers = [(res) => res.writeHead(404).end(), whole];
  expect((await download()).error?.message).toContain("answered 404");
  expect(asked).toBe(1);
});
