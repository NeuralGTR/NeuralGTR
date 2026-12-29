/**
 * `ngtr models serve` and its key (cli/local-models.ts, docs/product/local-models.md#running-on-a-server): the real
 * server in this process, the app's local-core.ts and local API behind it, and a stand-in llama-server
 * (src/test/fake-llama-server.mjs) as a real process; requests are real HTTP. The refusals are checked as well as the
 * happy path: another address without --allow-network, a key others can read, no key, a page that isn't listed.
 */

import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ggufFile } from "../src/test/gguf-file";
import { localModelsCommand, parseFlags, serverKey } from "./local-models";

const FAKE = path.join(import.meta.dirname, "..", "src", "test", "fake-llama-server.mjs");
let data: string;
let err: string;
let out: string;

class Exit extends Error {}
beforeEach(() => {
  data = mkdtempSync(path.join(os.tmpdir(), "ngtr-serve-"));
  err = "";
  out = "";
  vi.spyOn(process.stderr, "write").mockImplementation((s) => ((err += String(s)), true));
  vi.spyOn(process.stdout, "write").mockImplementation((s) => ((out += String(s)), true));
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Exit(`exit ${code}`);
  });
  vi.stubEnv("NEURALGTR_LLAMA_SERVER", FAKE);
  for (const v of ["NEURALGTR_HOST", "NEURALGTR_PORT", "NEURALGTR_ALLOW_NETWORK", "NEURALGTR_ORIGINS", "NEURALGTR_IDLE_MINUTES", "NEURALGTR_DATA"]) vi.stubEnv(v, undefined);
  // Ollama's and LM Studio's folders aren't looked for in the user's real home.
  for (const home of ["HOME", "USERPROFILE"]) vi.stubEnv(home, data);
});
afterEach(() => {
  // A server a test started stops as it would on `systemctl stop`.
  vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  process.emit("SIGTERM");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(data, { recursive: true, force: true });
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const a = s.address() as { port: number };
      s.close(() => resolve(a.port));
    });
  });

/** Runs the command; the exit code it would end with (0 when it returns). */
async function ngtr(...argv: string[]): Promise<number> {
  try {
    await localModelsCommand(argv);
    return 0;
  } catch (e) {
    if (e instanceof Exit) return Number(e.message.slice(5));
    throw e;
  }
}

describe("the server's options", () => {
  it("reads the environment, and a flag wins", () => {
    const env = { NEURALGTR_HOST: "0.0.0.0", NEURALGTR_ALLOW_NETWORK: "1", NEURALGTR_ORIGINS: "https://a.example, https://b.example", NEURALGTR_DATA: "/srv/m" };
    expect(parseFlags([], env)).toMatchObject({ host: "0.0.0.0", allowNetwork: true, origins: ["https://a.example", "https://b.example"], data: "/srv/m", port: "11800" });
    expect(parseFlags(["--host", "127.0.0.1", "--origin", "https://c.example", "--port", "12000"], env)).toMatchObject({ host: "127.0.0.1", origins: ["https://c.example"], port: "12000" });
    expect(parseFlags([], {})).toMatchObject({ host: "127.0.0.1", allowNetwork: false, origins: [] });
    expect(() => parseFlags(["--hots", "x"], {})).toThrow(/--hots/);
  });
});

describe("the server's key", () => {
  it.skipIf(process.platform === "win32")("is made once, for its owner only, and refused once others can read it", () => {
    const key = serverKey(data);
    expect(key).toMatch(/^ngtr-local-[A-Za-z0-9_-]{43}$/);
    expect(statSync(path.join(data, "api-key")).mode & 0o777).toBe(0o600);
    expect(serverKey(data)).toBe(key);
    chmodSync(path.join(data, "api-key"), 0o644);
    expect(() => serverKey(data)).toThrow(/chmod 600/);
    chmodSync(path.join(data, "api-key"), 0o600);
    const fresh = serverKey(data, true);
    expect(fresh).not.toBe(key);
    expect(readFileSync(path.join(data, "api-key"), "utf8").trim()).toBe(fresh);
  });

  it("refuses a file that isn't a key it made", () => {
    serverKey(data);
    writeFileSync(path.join(data, "api-key"), "hunter2\n", { mode: 0o600 });
    expect(() => serverKey(data)).toThrow(/doesn't hold a key/);
  });
});

describe("ngtr models serve", () => {
  it.each([
    ["every address without --allow-network", ["--host", "0.0.0.0"], /--allow-network/],
    ["a LAN address without it", ["--host", "192.168.1.5"], /--allow-network/],
    ["a host name", ["--host", "models.example", "--allow-network"], /isn't an address/],
    ["a wildcard origin", ["--origin", "*"], /isn't a web address/],
    ["a bad idle time", ["--idle-minutes", "-1"], /whole number/],
    ["a privileged port", ["--port", "80"], /1024/],
  ])("refuses %s, and listens nowhere", async (_name, flags, said) => {
    expect(await ngtr("serve", "--data", data, ...flags)).toBe(2);
    expect(err).toMatch(said);
  });

  it.skipIf(process.platform === "win32")("serves the pulled models on loopback, with the key only, and never prints the key", async () => {
    const model = path.join(data, "own.gguf");
    writeFileSync(model, ggufFile({ "general.architecture": "llama", "llama.context_length": 4096 }, {}));
    writeFileSync(path.join(data, "local-models.json"), JSON.stringify([{ id: "own", name: "Own", path: model, size: 1000, managed: false }]));
    const port = await freePort();
    expect(await ngtr("serve", "--data", data, "--port", String(port), "--origin", "https://app.example")).toBe(0);
    const key = readFileSync(path.join(data, "api-key"), "utf8").trim();
    expect(err).toContain(`http://127.0.0.1:${port}/v1`);
    expect(err + out).not.toContain(key);

    const url = `http://127.0.0.1:${port}/v1`;
    const auth = { authorization: `Bearer ${key}` };
    const models = (await (await fetch(`${url}/models`, { headers: auth })).json()) as { data: { id: string }[] };
    expect(models.data.map((m) => m.id)).toEqual(["own"]);
    expect((await fetch(`${url}/models`)).status).toBe(401);
    expect((await fetch(`${url}/models`, { headers: { ...auth, origin: "https://evil.example" } })).status).toBe(403);
    const listed = await fetch(`${url}/models`, { headers: { ...auth, origin: "https://app.example" } });
    expect(listed.headers.get("access-control-allow-origin")).toBe("https://app.example");

    // A request that names the model loads it in the engine, which gets the gateway's secret, never the caller's key.
    const reply = await fetch(`${url}/chat/completions`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ model: "own", messages: [{ role: "user", content: "hi" }] }) });
    expect(reply.status).toBe(200);
    const said = JSON.parse(((await reply.json()) as { choices: { message: { content: string } }[] }).choices[0].message.content) as { model: string; auth: boolean };
    expect(said).toMatchObject({ model: "own", auth: true });
    await vi.waitFor(() => expect(err).toMatch(/own is ready/), { timeout: 3000 });
    expect(err + out).not.toContain(key);
  });
});

describe("ngtr models local", () => {
  it("lists, shows the key only when asked, and removes a model while leaving the user's own file", async () => {
    const model = path.join(data, "own.gguf");
    writeFileSync(model, ggufFile({ "general.architecture": "llama" }, {}));
    writeFileSync(path.join(data, "local-models.json"), JSON.stringify([{ id: "own", name: "Own", path: model, size: 1000, managed: false }]));
    expect(await ngtr("local", "--data", data)).toBe(0);
    expect(out).toMatch(/^own {2}/);
    out = "";
    expect(await ngtr("local", "key", "--data", data)).toBe(0);
    expect(out.trim()).toBe(readFileSync(path.join(data, "api-key"), "utf8").trim());
    expect(await ngtr("local", "remove", "own", "--data", data)).toBe(0);
    expect(statSync(model).isFile()).toBe(true);
    expect(JSON.parse(readFileSync(path.join(data, "local-models.json"), "utf8"))).toEqual([]);
  });

  it("refuses a pull of something that isn't a Hugging Face repository or link", async () => {
    expect(await ngtr("pull", "https://evil.example/model.gguf", "--data", data)).toBe(2);
    expect(await ngtr("pull", "--data", data)).toBe(2);
  });
});
