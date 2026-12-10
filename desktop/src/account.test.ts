/**
 * account.ts's IPC handlers through the raw message the page sends and the real sender check (desktop/AGENTS.md#tests):
 * which saved sign-in a launch takes up, and which service addresses signing in accepts, in a run from source and in
 * the installed app. Only Electron is stood in for, with `userData` in a temporary folder and a keychain that
 * encrypts by reversing the bytes.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  packaged: true,
  opened: [] as string[],
  /** The service, as the main process's net.fetch reaches it: offline unless a test answers. */
  fetch: (() => Promise.reject(new Error("offline"))) as (url: string, init?: RequestInit) => Promise<Response>,
}));

vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => electron.handlers.set(channel, fn) },
  app: {
    getPath: () => electron.userData,
    getVersion: () => "0.1.0",
    get isPackaged() {
      return electron.packaged;
    },
    focus: () => undefined,
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  },
  shell: { openExternal: async (url: string) => void electron.opened.push(url) },
  net: { fetch: (url: string, init?: RequestInit) => electron.fetch(url, init) },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null, getFocusedWindow: () => null },
  dialog: {},
}));

type Reply = { ok: true; value: { status: string; server: string; user?: { email: string } } } | { ok: false; error: string };

/** A fresh launch: the module's state starts from the saved files, as when the app opens. */
async function launch({ packaged }: { packaged: boolean }) {
  electron.packaged = packaged;
  electron.handlers.clear();
  vi.resetModules();
  const { installAccount } = await import("./account");
  const { APP_ORIGIN } = await import("./policy");
  installAccount();
  return async (channel: string, arg: unknown = {}, url = `${APP_ORIGIN}/app`): Promise<Reply> => {
    const fn = electron.handlers.get(channel);
    if (!fn) throw new Error(`No handler for ${channel}`);
    return (await fn({ senderFrame: { url }, sender: {} }, arg)) as Reply;
  };
}

/** What account.ts saves after signing in (account.bin), as the keychain stand-in encrypts it. */
function saveSignIn(server: string) {
  const saved = { server, token: "tok_123", user: { id: "usr_1", email: "person@example.com", name: "Person" } };
  writeFileSync(path.join(electron.userData, "account.bin"), Buffer.from(JSON.stringify(saved)).reverse());
}

beforeEach(() => {
  electron.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-account-"));
  electron.opened = [];
  electron.fetch = () => Promise.reject(new Error("offline"));
});
afterEach(() => rmSync(electron.userData, { recursive: true, force: true }));

describe("the saved sign-in a launch takes up", () => {
  // A run from source and the installed app share the data folder. A sign-in a run from source made to the local dev
  // server used to come up "signed in" in the installed app, which then sent sync and the session check to a dev
  // server: Settings said signed in while the chat asked to sign in and nothing synced.
  it.each([
    ["http://localhost:3000", false, "signed-in"],
    ["http://localhost:3000", true, "signed-out"],
    ["http://127.0.0.1:3000", true, "signed-out"],
    ["https://neuralgtr.example", false, "signed-in"],
    ["https://neuralgtr.example", true, "signed-in"],
  ])("%s, installed %s -> %s", async (server, packaged, want) => {
    saveSignIn(server);
    const invoke = await launch({ packaged });
    const r = await invoke("account:status");
    if (!r.ok) throw new Error(r.error);
    expect(r.value.status).toBe(want);
    if (want === "signed-in") expect(r.value).toMatchObject({ server, user: { email: "person@example.com" } });
    else expect(r.value.server).not.toBe(server);
  });

  it("answers only the app's own pages", async () => {
    saveSignIn("https://neuralgtr.example");
    const invoke = await launch({ packaged: true });
    await expect(invoke("account:status", {}, "https://evil.example/")).rejects.toThrow("Not allowed.");
  });
});

describe("signing in to another server", () => {
  it.each([
    ["http://localhost:3000", false, true],
    ["http://localhost:3000", true, false],
    ["https://neuralgtr.example", true, true],
    ["http://neuralgtr.example", false, false],
  ])("%s, installed %s -> accepted %s", async (server, packaged, accepted) => {
    const invoke = await launch({ packaged });
    const r = await invoke("account:sign-in", { server });
    expect(r.ok).toBe(accepted);
    if (r.ok) expect(r.value).toMatchObject({ status: "waiting", server });
    else expect(r.error).toMatch(/https address/);
    await invoke("account:cancel");
  });
});

describe("the relay to the service's hosted models (docs/product/desktop.md#hosted-models)", () => {
  /** A launch's relay, and what the service got: the bundled server's requests go to it over loopback. */
  async function relay({ packaged, signedIn }: { packaged: boolean; signedIn: boolean }) {
    if (signedIn) saveSignIn("https://neuralgtr.example");
    await launch({ packaged });
    const { startRelay } = await import("./account");
    const { url, secret } = await startRelay();
    const got: { url: string; cookie: string | null; body: string | null }[] = [];
    electron.fetch = async (u, init) => {
      const headers = new Headers(init?.headers);
      const body = init?.body ? await new Response(init.body as BodyInit).text() : null;
      got.push({ url: u, cookie: headers.get("cookie"), body });
      if (u.endsWith("/chat/completions")) {
        return new Response(JSON.stringify({ error: "You've used the guest allowance." }), {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "60", "set-cookie": "ngtr_session=other" },
        });
      }
      return Response.json({ object: "list", data: [{ id: "open-model" }] });
    };
    return { url, secret, got };
  }

  it.each([
    ["no secret", {}],
    ["the wrong key", { authorization: "Bearer not-the-secret-not-the-secret-not-the" }],
  ])("refuses a request with %s", async (_name, headers) => {
    const { url, got } = await relay({ packaged: true, signedIn: true });
    expect((await fetch(`${url}/hosted/v1/models`, { headers })).status).toBe(403);
    expect(got).toEqual([]);
  });

  it.each([
    [true, "ngtr_session=tok_123"],
    [false, null],
  ])("signed in %s: the model list goes to the service with the session cookie %s", async (signedIn, cookie) => {
    // A run from source: signed out, it uses the local dev server.
    const { url, secret, got } = await relay({ packaged: false, signedIn });
    const res = await fetch(`${url}/hosted/v1/models`, { headers: { authorization: `Bearer ${secret}` } });
    expect(await res.json()).toEqual({ object: "list", data: [{ id: "open-model" }] });
    const server = signedIn ? "https://neuralgtr.example" : "http://localhost:3000";
    expect(got).toEqual([{ url: `${server}/api/hosted/v1/models`, cookie, body: null }]);
  });

  it("passes a chat on, and the service's answer back with its wait but never its cookies", async () => {
    const { url, secret, got } = await relay({ packaged: true, signedIn: true });
    const body = JSON.stringify({ model: "open-model", stream: true, messages: [{ role: "user", content: "Hi" }] });
    const res = await fetch(`${url}/hosted/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toEqual({ error: "You've used the guest allowance." });
    expect(got).toEqual([{ url: "https://neuralgtr.example/api/hosted/v1/chat/completions", cookie: "ngtr_session=tok_123", body }]);
  });

  it("passes a web search on to the service, only with the secret", async () => {
    const { url, secret, got } = await relay({ packaged: true, signedIn: true });
    const body = JSON.stringify({ query: "rust release" });
    expect((await fetch(`${url}/hosted/v1/search`, { method: "POST", body })).status).toBe(403);
    expect(got).toEqual([]);
    expect((await fetch(`${url}/hosted/v1/search`, { method: "POST", headers: { "x-neuralgtr-relay": secret }, body })).status).toBe(200);
    expect(got).toEqual([{ url: "https://neuralgtr.example/api/hosted/v1/search", cookie: "ngtr_session=tok_123", body }]);
  });

  it.each([
    ["GET", "/hosted/health", 204],
    ["GET", "/hosted/v1/embeddings", 404],
    ["POST", "/hosted/v1/models", 404],
    ["GET", "/hosted/v1/search", 404],
    ["GET", "/hosted/../api/providers/relay", 404],
  ])("%s %s -> %i, without asking the service", async (method, pathname, status) => {
    const { url, secret, got } = await relay({ packaged: true, signedIn: true });
    expect((await fetch(`${url}${pathname}`, { method, headers: { authorization: `Bearer ${secret}` } })).status).toBe(status);
    expect(got).toEqual([]);
  });

  it("says so when the installed app has no service to ask", async () => {
    const { url, secret, got } = await relay({ packaged: true, signedIn: false });
    const res = await fetch(`${url}/hosted/v1/models`, { headers: { authorization: `Bearer ${secret}` } });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/no NeuralGTR service set/) });
    expect(got).toEqual([]);
  });

  it("turns a proxy's error page into plain words, never passing the page on as the reply", async () => {
    const { url, secret } = await relay({ packaged: true, signedIn: true });
    electron.fetch = async () =>
      new Response("<!DOCTYPE html><html><head><title>Application Error</title></head></html>", { status: 503, headers: { "content-type": "text/html" } });
    const res = await fetch(`${url}/hosted/v1/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: "{}" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "neuralgtr.example didn't answer (HTTP 503). Try again in a minute." });
  });

  it("says which service didn't answer", async () => {
    const { url, secret } = await relay({ packaged: true, signedIn: true });
    electron.fetch = () => Promise.reject(new Error("offline"));
    const res = await fetch(`${url}/hosted/v1/models`, { headers: { authorization: `Bearer ${secret}` } });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: expect.stringMatching(/neuralgtr\.example/) });
  });
});
