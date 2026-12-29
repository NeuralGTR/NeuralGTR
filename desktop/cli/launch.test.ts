import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { localApiConnection } from "./launch";
import { standalone } from "./standalone";

const KEY_A = `ngtr-local-${"a".repeat(43)}`;
const KEY_B = `ngtr-local-${"b".repeat(43)}`;

// A stand-in for the local API (the desktop app's, or ngtr models serve's): its model list, for the right key only.
let server: Server;
let origin = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${KEY_A}`) return res.writeHead(401).end("{}");
    if (req.url === "/v1/models") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "qwen3.5-4b" }] }));
    res.writeHead(404).end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NEURALGTR_MODEL_CATALOG_URL = `${origin}/catalog.json`;
});
afterAll(() => server.close());

let tmp = "";
const fresh = () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), "ngtr-local-"));
  const dir = path.join(tmp, "ngtr");
  const data = path.join(tmp, "local");
  mkdirSync(dir);
  mkdirSync(data);
  return { dir, data };
};
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("this computer's local models in ngtr's chats and Code", () => {
  it("lists the local API's models with the key ngtr has, as the user's own connection", async () => {
    const { dir, data } = fresh();
    const conn = localApiConnection(dir, { NGTR_LOCAL_API_URL: origin, NGTR_LOCAL_API_KEY: KEY_A, NEURALGTR_DATA: data });
    expect(conn).toMatchObject({ kind: "custom", baseUrl: `${origin}/v1`, key: KEY_A, where: "device" });
    const list = (await (await standalone([conn!], null).fetch("/api/models")).json()) as { data: { id: string; provider: { label: string } }[] };
    expect(list.data.map((m) => m.id)).toEqual(["ext:ngtrlocal:qwen3.5-4b"]);
    expect(list.data[0].provider.label).toBe("This computer");
  });

  it("takes ngtr models serve's own key, and the address and key ngtr launch kept, the environment first", () => {
    const { dir, data } = fresh();
    writeFileSync(path.join(data, "api-key"), `${KEY_A}\n`, { mode: 0o600 });
    expect(localApiConnection(dir, { NEURALGTR_DATA: data })?.key).toBe(KEY_A);
    writeFileSync(path.join(dir, "launch.json"), JSON.stringify({ origin: "http://127.0.0.1:11999", key: KEY_B }));
    expect(localApiConnection(dir, { NEURALGTR_DATA: data })).toMatchObject({ key: KEY_B, baseUrl: "http://127.0.0.1:11999/v1" });
    expect(localApiConnection(dir, { NEURALGTR_DATA: data, NGTR_LOCAL_API_KEY: KEY_A })?.key).toBe(KEY_A);
  });

  it("has none without a key, at an address off this computer, or with a server key others can read", () => {
    const { dir, data } = fresh();
    expect(localApiConnection(dir, { NEURALGTR_DATA: data })).toBeNull();
    expect(localApiConnection(dir, { NEURALGTR_DATA: data, NGTR_LOCAL_API_KEY: "short" })).toBeNull();
    expect(localApiConnection(dir, { NEURALGTR_DATA: data, NGTR_LOCAL_API_KEY: KEY_A, NGTR_LOCAL_API_URL: "http://192.168.1.5:11800" })).toBeNull();
    if (process.platform !== "win32") {
      writeFileSync(path.join(data, "api-key"), `${KEY_A}\n`);
      chmodSync(path.join(data, "api-key"), 0o644);
      expect(localApiConnection(dir, { NEURALGTR_DATA: data })).toBeNull();
    }
  });

  it("lists nothing, without failing, while no local API answers", async () => {
    const { dir } = fresh();
    const conn = localApiConnection(dir, { NGTR_LOCAL_API_URL: "http://127.0.0.1:9", NGTR_LOCAL_API_KEY: KEY_A });
    const list = (await (await standalone([conn!], null).fetch("/api/models")).json()) as { data: unknown[] };
    expect(list.data).toEqual([]);
  });
});
