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
  /** There is a browser to open. */
  browser: true,
  /** The service, as the main process's net.fetch reaches it: offline unless a test answers. */
  fetch: (() => Promise.reject(new Error("offline"))) as (url: string, init?: RequestInit) => Promise<Response>,
}));

vi.mock("./app-host/system", () => ({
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
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s: string) => Buffer.from(s).reverse(),
    decryptStringAsync: async (b: Buffer) => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false }),
  },
  shell: { openExternal: async (url: string) => (electron.browser ? void electron.opened.push(url) : Promise.reject(new Error("no browser"))) },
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
  await (await import("./keychain")).startKeychain();
  await installAccount(() => undefined);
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
  electron.browser = true;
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

it("says so when the browser can't be opened, instead of waiting for it", async () => {
  electron.browser = false;
  const invoke = await launch({ packaged: true });
  await invoke("account:sign-in", { server: "https://neuralgtr.example" });
  await vi.waitFor(async () => expect(await invoke("account:status")).toMatchObject({ value: { status: "signed-out", error: expect.stringContaining("your browser") } }));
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

describe("the window's phone relay (docs/product/local-anywhere.md#on-the-other-device)", () => {
  const ROOM = "abcdefghijklmnopqrstuv";
  /** A launch, and what the service's relay got from the window's requests. */
  async function forward({ signedIn }: { signedIn: boolean }) {
    if (signedIn) saveSignIn("https://neuralgtr.example");
    await launch({ packaged: true });
    const { relayForward } = await import("./account");
    const { APP_ORIGIN } = await import("./policy");
    const got: { url: string; method: string; cookie: string | null; body: string | null }[] = [];
    electron.fetch = async (u, init) => {
      const headers = new Headers(init?.headers);
      got.push({ url: u, method: init?.method ?? "GET", cookie: headers.get("cookie"), body: init?.body ? await new Response(init.body as BodyInit).text() : null });
      return init?.method === "POST" ? new Response(null, { status: 204 }) : new Response("data: frame\n\n", { headers: { "content-type": "text/event-stream", "set-cookie": "x=1" } });
    };
    const send = (method: string, pathAndQuery: string, body?: string) => {
      const req = new Request(`${APP_ORIGIN}${pathAndQuery}`, { method, ...(body ? { body } : {}) });
      return relayForward(req, new URL(req.url));
    };
    return { send, got };
  }

  it.each([
    ["listening as the device that uses the computer", "GET", `/api/relay/${ROOM}?as=phone`, true],
    ["posting a frame as that device", "POST", `/api/relay/${ROOM}?as=phone`, true],
    ["listening as the computer", "GET", `/api/relay/${ROOM}?as=desktop`, false],
    ["no side named", "GET", `/api/relay/${ROOM}`, false],
    ["a second parameter", "GET", `/api/relay/${ROOM}?as=phone&to=x`, false],
    ["not a room", "GET", "/api/relay/short?as=phone", false],
    ["a path below a room", "GET", `/api/relay/${ROOM}/x?as=phone`, false],
    ["another method", "DELETE", `/api/relay/${ROOM}?as=phone`, false],
    ["another route", "GET", "/api/remote", false],
  ])("%s -> forwarded %s", async (_name, method, pathAndQuery, forwarded) => {
    const { send, got } = await forward({ signedIn: true });
    const res = await send(method, pathAndQuery, method === "POST" ? "sealed" : undefined);
    expect(res !== null).toBe(forwarded);
    expect(got.length).toBe(forwarded ? 1 : 0);
    if (forwarded) expect(got[0].url).toBe(`https://neuralgtr.example/api/relay/${ROOM}?as=phone`);
  });

  it("answers as a relay that is off when the build names no service", async () => {
    const { send, got } = await forward({ signedIn: false });
    expect((await send("GET", `/api/relay/${ROOM}?as=phone`))?.status).toBe(404);
    expect(got).toEqual([]);
  });

  it("streams the relay back without the session or the service's cookies", async () => {
    const { send, got } = await forward({ signedIn: true });
    const res = (await send("GET", `/api/relay/${ROOM}?as=phone`))!;
    expect(await res.text()).toBe("data: frame\n\n");
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(got[0].cookie).toBeNull();
    const posted = (await send("POST", `/api/relay/${ROOM}?as=phone`, "sealed"))!;
    expect(posted.status).toBe(204);
    expect(got[1]).toMatchObject({ method: "POST", body: "sealed", cookie: null });
  });

  it("names this computer's account id, so the window leaves itself out", async () => {
    const invoke = await launch({ packaged: true });
    const a = await invoke("account:status");
    const b = await invoke("account:status");
    if (!a.ok || !b.ok) throw new Error("no status");
    expect((a.value as { computer?: string }).computer).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect((b.value as { computer?: string }).computer).toBe((a.value as { computer?: string }).computer);
  });
});
