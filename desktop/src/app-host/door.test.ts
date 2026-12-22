/** The native app's way to the bundled web app, over real HTTP: who gets in, and that answers stream. */

import { request } from "node:http";

import { beforeAll, describe, expect, it } from "vitest";

import { KEY_HEADER, openDoor } from "./door";

const seen: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
let door: { origin: string; key: string };
let release: () => void = () => undefined;
let cancelled: Promise<void>;

beforeAll(async () => {
  door = await openDoor(async (req) => {
    seen.push({ url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() });
    const { pathname } = new URL(req.url);
    if (pathname === "/broken") throw new Error("down");
    if (pathname === "/stream") {
      let ended: () => void = () => undefined;
      cancelled = new Promise((r) => (ended = r));
      const more = new Promise<void>((r) => (release = r));
      return new Response(
        new ReadableStream({
          async start(c) {
            c.enqueue(new TextEncoder().encode("one"));
            await more;
            c.enqueue(new TextEncoder().encode("two"));
            c.close();
          },
          cancel: () => ended(),
        }),
      );
    }
    return new Response("fine", { status: 201, headers: { "content-encoding": "gzip", "set-cookie": "a=b", "x-kept": "yes" } });
  });
});

/** Node's own request, which lets a test set `Host` and `Origin` as another program could. */
const get = (path: string, headers: Record<string, string>) =>
  new Promise<number>((resolve, reject) => {
    const r = request(door.origin, { path, headers, agent: false }, (res) => (res.resume(), resolve(res.statusCode ?? 0)));
    r.on("error", reject).end();
  });

describe("who gets in", () => {
  it.each([
    ["no key", () => ({})],
    ["a wrong key", () => ({ [KEY_HEADER]: "x" })],
    ["an empty key", () => ({ [KEY_HEADER]: "" })],
    ["a web page with the key", () => ({ [KEY_HEADER]: door.key, origin: "https://evil.example" })],
    ["a name pointed at this address", () => ({ [KEY_HEADER]: door.key, host: "evil.example" })],
    ["localhost by name", () => ({ [KEY_HEADER]: door.key, host: `localhost:${new URL(door.origin).port}` })],
  ])("not %s", async (_name, headers) => {
    const before = seen.length;
    expect(await get("/api/chat", headers())).toBe(403);
    expect(seen).toHaveLength(before);
  });

  it.each(["http://evil.example/api", "//evil.example/api"])("no request to another address: %s", async (path) => {
    expect(await get(path, { [KEY_HEADER]: door.key })).toBe(403);
  });
});

it("passes a request and its answer on, without the key", async () => {
  const res = await fetch(`${door.origin}/api/chat?a=1`, { method: "POST", body: "hello", headers: { [KEY_HEADER]: door.key, "x-mine": "1" } });
  expect([res.status, await res.text(), res.headers.get("x-kept"), res.headers.get("set-cookie"), res.headers.get("content-encoding")]).toEqual([201, "fine", "yes", null, null]);
  const got = seen.at(-1)!;
  expect(got).toMatchObject({ url: "http://app/api/chat?a=1", method: "POST", body: "hello" });
  expect(got.headers["x-mine"]).toBe("1");
  expect(JSON.stringify(got)).not.toContain(door.key);
});

it("answers while the server still writes, and tells it when the app stops listening", async () => {
  const headers = { [KEY_HEADER]: door.key };
  const reader = (await fetch(`${door.origin}/stream`, { headers })).body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("one");
  release();
  expect(new TextDecoder().decode((await reader.read()).value)).toBe("two");

  const stop = new AbortController();
  const second = (await fetch(`${door.origin}/stream`, { headers, signal: stop.signal })).body!.getReader();
  await second.read();
  stop.abort();
  await cancelled;
});

it("says when the server can't be reached", async () => {
  expect(await get("/broken", { [KEY_HEADER]: door.key })).toBe(502);
});
