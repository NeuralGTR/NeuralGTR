/**
 * Pairing and Local Anywhere in agent-host.ts, through the raw messages the page and the agent host send
 * (desktop/AGENTS.md#tests): what is kept, what the host is told to serve, and who is asked. Only Electron is stood in
 * for: the host's process records what it gets, the keychain encrypts by reversing the bytes.
 */

import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodeDeviceConnections, normalizeConnection } from "@/lib/models/providers";

const e = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  host: null as null | { emit: (name: string, m: unknown) => void; got: Record<string, unknown>[] },
  answer: { response: 0, checkboxChecked: false },
  asked: [] as string[],
  awake: 0,
  killed: 0,
  keychain: true,
  /** It is there, and says no to every key. */
  refuses: false,
}));

vi.mock("../app-host/system", () => {
  const stub = new Proxy({}, { get: () => vi.fn() });
  return {
    ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => e.handlers.set(channel, fn), on: vi.fn() },
    app: { getPath: () => e.userData, getVersion: () => "0.0.0", on: vi.fn(), isPackaged: true, getPreferredSystemLanguages: () => ["en-US"] },
    dialog: { showMessageBox: async (o: { message: string; detail: string }) => (e.asked.push(`${o.message} ${o.detail}`), e.answer) },
    powerSaveBlocker: { start: () => (e.awake++, 1), stop: () => void e.awake-- },
    safeStorage: { isAsyncEncryptionAvailable: async () => e.keychain, encryptStringAsync: async (s: string) => { if (e.refuses) throw new Error("The user said no."); return Buffer.from(s).reverse(); }, decryptStringAsync: async (b: Buffer) => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false }), },
    BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => null, fromWebContents: () => null },
    Notification: class {
      static isSupported = () => false;
    },
    utilityProcess: {
      fork: () => {
        const p = new EventEmitter();
        e.host = { emit: (n, m) => void p.emit(n, m), got: [] };
        return Object.assign(p, { stdout: null, stderr: null, kill: () => (e.killed++, true), postMessage: (m: Record<string, unknown>) => void e.host!.got.push(m) });
      },
    },
    shell: stub,
    session: stub,
    net: { fetch: () => Promise.reject(new Error("offline")) },
    WebContentsView: class {},
    Menu: stub,
    clipboard: stub,
    desktopCapturer: stub,
    screen: stub,
    autoUpdater: stub,
    nativeTheme: stub,
  };
});

const resources = Object.getOwnPropertyDescriptor(process, "resourcesPath");
let work: { sharing: boolean } | null = null;

let stop: () => Promise<void> = async () => undefined;

/** A launch of the app with what userData holds. */
async function launch() {
  e.handlers.clear();
  vi.resetModules();
  const { installAgentHost } = await import("./agent-host");
  const { APP_ORIGIN } = await import("../policy");
  await (await import("../keychain")).startKeychain();
  ({ stop } = await installAgentHost({ origin: "http://127.0.0.1:9", token: "t" }, (w) => (work = w), () => undefined));
  return async (channel: string, arg: unknown = {}, url = `${APP_ORIGIN}/app`) => (await e.handlers.get(channel)!({ senderFrame: { url }, sender: {} }, arg)) as { ok: boolean; value?: unknown; error?: string };
}

const pairing = (n: number, use?: "models") => ({ id: `p${n}`, name: `D${n}`, relay: "https://r.test", room: `room${n}`, key: `key${n}`, createdAt: n, access: "steer", ...(use ? { use } : {}) });
const served = () => (e.host!.got.findLast((m) => m.t === "phones") as { list: { id: string }[] }).list.map((p) => p.id);
/** The host's question for a browser of the account, and the main process's answer. */
async function lobby(use?: string) {
  e.host!.emit("message", { t: "lobby-ask", id: 7, name: "Safari on iOS", code: "123 456", use });
  await vi.waitFor(() => expect(e.host!.got.some((m) => m.t === "called" && m.id === 7)).toBe(true));
  const at = e.host!.got.findIndex((m) => m.t === "called" && m.id === 7);
  return e.host!.got.splice(at, 1)[0].value;
}

beforeEach(() => {
  e.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-host-"));
  mkdirSync(path.join(e.userData, "agent-host"));
  writeFileSync(path.join(e.userData, "agent-host", "host.cjs"), "");
  Object.defineProperty(process, "resourcesPath", { value: e.userData, configurable: true });
  e.answer = { response: 0, checkboxChecked: false };
  e.asked = [];
  e.awake = 0;
  e.keychain = true;
  e.refuses = false;
  work = null;
});
afterEach(() => {
  vi.useRealTimers();
  if (resources) Object.defineProperty(process, "resourcesPath", resources);
  rmSync(e.userData, { recursive: true, force: true });
});

describe("Local Anywhere in the main process", () => {
  it.each([["anywhere:get"], ["anywhere:set"], ["phone:pair"], ["phone:list"], ["phone:remove"]])("refuses %s from another page", async (channel) => {
    const call = await launch();
    await expect(call(channel, { on: true }, "https://evil.example/")).rejects.toThrow("Not allowed.");
    expect((await call("anywhere:get")).value).toEqual({ on: false, awake: false, trust: "ask" });
  });

  it("is off until turned on: no pairing, no joins, and a question is never shown", async () => {
    const call = await launch();
    expect(await call("phone:pair", { relay: "https://r.test", use: "models" })).toMatchObject({ ok: false });
    expect(await lobby("models")).toBe(null);
    expect(e.asked).toEqual([]);
  });

  it("serves the browsers' pairings only while it is on, keeps the app running for them, and remembers both", async () => {
    let call = await launch();
    await call("anywhere:set", { on: true });
    e.host!.emit("message", { t: "paired", pairing: pairing(1) });
    e.host!.emit("message", { t: "paired", pairing: pairing(2, "models") });
    expect(served()).toEqual(["p1", "p2"]);
    expect(work?.sharing).toBe(true);

    call = await launch();
    expect((e.host!.got.find((m) => m.t === "init") as { phones: object[] }).phones).toEqual([pairing(1), pairing(2, "models")]);
    await call("anywhere:set", { on: false });
    expect(served()).toEqual(["p1"]);
    expect(work?.sharing).toBe(false);
    const list = (await call("phone:list")).value as { phones: { id: string; use: string }[] };
    expect(list.phones.map((p) => [p.id, p.use])).toEqual([["p1", "code"], ["p2", "models"]]);
    expect(JSON.stringify(list)).not.toContain("key2");
    expect(readFileSync(path.join(e.userData, "phone-pairings.bin"), "utf8")).not.toContain("key2");
  });

  // docs/product/local-anywhere.md#sharing-with-other-people: an invite for another person carries checked terms to the
  // host; the guest is listed apart, with today's count from the host, and its terms can be changed later.
  it("invites a guest with terms, lists them with today's count, and changes their limit", async () => {
    const call = await launch();
    await call("anywhere:set", { on: true });
    expect(await call("phone:pair", { relay: "https://r.test", use: "models", guest: { label: " " } })).toMatchObject({ ok: false, error: "Give the person a name." });
    expect(await call("phone:pair", { relay: "https://r.test", use: "code", guest: { label: "Sam" } })).toMatchObject({ ok: false });
    const asked = call("phone:pair", { relay: "https://r.test", use: "models", guest: { label: "Sam", perDay: 3.7, extra: "x" } });
    await vi.waitFor(() => expect(e.host!.got.some((m) => m.t === "pair")).toBe(true));
    const pair = e.host!.got.find((m) => m.t === "pair") as { id: number; guest: unknown; use: string };
    expect(pair).toMatchObject({ use: "models", guest: { label: "Sam", perDay: 3 } });
    e.host!.emit("message", { t: "reply", id: pair.id, ok: true, value: { link: "https://r.test/pair/models#x", expiresAt: 1 } });
    expect((await asked).ok).toBe(true);

    e.host!.emit("message", { t: "paired", pairing: { ...pairing(7, "models"), name: "Sam", guest: { label: "Sam", perDay: 3 } } });
    const listed = call("phone:list");
    await vi.waitFor(() => expect(e.host!.got.some((m) => m.t === "guest-usage")).toBe(true));
    const usage = e.host!.got.find((m) => m.t === "guest-usage") as { id: number };
    e.host!.emit("message", { t: "reply", id: usage.id, ok: true, value: { p7: 2 } });
    expect(((await listed).value as { phones: object[] }).phones).toEqual([expect.objectContaining({ id: "p7", guest: { label: "Sam", perDay: 3 }, usedToday: 2 })]);

    await call("phone:set", { id: "p7", guest: { perDay: 50 } });
    expect(served()).toEqual(["p7"]);
    expect((e.host!.got.findLast((m) => m.t === "phones") as { list: { guest?: object }[] }).list[0].guest).toEqual({ label: "Sam", perDay: 50 });
  });

  it("asks about a browser of the account each time until told not to, with its own question and answer", async () => {
    const call = await launch();
    await call("anywhere:set", { on: true });
    expect(await lobby("models")).toBe(null);
    expect(e.asked[0]).toContain("123 456");
    e.answer = { response: 1, checkboxChecked: true };
    expect(await lobby("models")).toBe("watch");
    expect(await lobby("models")).toBe("watch");
    expect(e.asked).toHaveLength(2);
    // Trusted with the models isn't trusted with Code.
    e.answer = { response: 0, checkboxChecked: false };
    expect(await lobby()).toBe(null);
    expect(e.asked).toHaveLength(3);
  });

  it("keeps the computer awake while a model answers, or always when asked to", async () => {
    const call = await launch();
    await call("anywhere:set", { on: true });
    e.host!.emit("message", { t: "paired", pairing: pairing(2, "models") });
    expect(e.awake).toBe(0);
    e.host!.emit("message", { t: "anywhere", working: 1 });
    expect(e.awake).toBe(1);
    e.host!.emit("message", { t: "anywhere", working: 0 });
    expect(e.awake).toBe(0);
    await call("anywhere:set", { awake: true });
    expect(e.awake).toBe(1);
    await call("phone:remove", { id: "p2" });
    expect(e.awake).toBe(0);
  });

  it.each([[{ on: "yes" }], [{ trust: "full" }], [null], [{ awake: 1 }]])("takes only plain settings (%o)", async (bad) => {
    const call = await launch();
    await call("anywhere:set", bad);
    expect((await call("anywhere:get")).value).toEqual({ on: false, awake: false, trust: "ask" });
  });
});

describe("the names of the keys typed for this device", () => {
  const providers = encodeDeviceConnections(["Mistral", "https://user:sk-in-address@models.test/v1?key=sk-in-query"].map((label) => normalizeConnection({ kind: "custom", label, baseUrl: "https://models.test/v1", key: "sk-typed-0123456789" })));

  it.each([[true], [false]])("come from what the window said, with a keychain (%s) or without, and hold no key", async (keychain) => {
    e.keychain = keychain;
    const call = await launch();
    const { deviceKeyNames } = await import("./agent-host");
    expect(deviceKeyNames()).toEqual({ providers: [], search: false });
    await call("agent:providers", { value: providers, search: "typed" });
    expect(deviceKeyNames()).toEqual({ providers: ["Mistral", "models.test"], search: true });
    if (!keychain) return;
    await vi.waitFor(() => readFileSync(path.join(e.userData, "code-providers.bin")));
    await launch();
    expect((await import("./agent-host")).deviceKeyNames()).toEqual({ providers: ["Mistral", "models.test"], search: true });
  });
});

describe("the native app's host and the keys it holds", () => {
  const KEY = "sk-typed-0123456789";
  const providers = encodeDeviceConnections([normalizeConnection({ kind: "custom", label: "Mine", baseUrl: "https://models.test/v1", key: KEY })]);

  it.each([
    [true, false, true],
    [false, false, false],
    [true, true, false],
  ])("says how the keychain (there: %s, refuses: %s) took them, has them either way, and writes none down unsealed", async (keychain, refuses, sealed) => {
    Object.assign(e, { keychain, refuses });
    const call = await launch();
    const { heldKeys } = await import("../app-host/held-keys");
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ask = async (channel: string, arg?: unknown) => heldKeys(channel, (await call(channel, arg)).value);

    expect(await ask("agent:providers-get")).toMatchObject({ providers: null, held: { sealed: true } });
    expect(await ask("agent:providers", { value: providers, search: null })).toEqual({ sealed });
    expect(await ask("agent:providers-get")).toMatchObject({ providers, keychain, held: { sealed } });
    expect(said.mock.calls).toHaveLength(sealed ? 0 : 1);
    expect(JSON.stringify(said.mock.calls)).not.toMatch(new RegExp(`${KEY}|${providers.slice(0, 40)}`));
    if (refuses) expect(JSON.stringify(said.mock.calls)).toContain("The user said no.");
    said.mockRestore();
    const file = path.join(e.userData, "code-providers.bin");
    expect(existsSync(file)).toBe(sealed);
    // Another question's answer goes through as it is.
    expect(await heldKeys("code:projects", true)).toBe(true);
  });
});

describe("sessions that can't be saved", () => {
  it("are said once, and again only after it had worked", async () => {
    await launch();
    const say = async (error: string | null) => {
      e.host!.emit("message", { t: "unsaved", error });
      await new Promise((r) => setTimeout(r, 0));
    };
    e.asked.length = 0;
    await say("ENOSPC: no space left on device");
    await say("ENOSPC: no space left on device");
    expect(e.asked).toHaveLength(1);
    expect(e.asked[0]).toContain("can’t be saved");
    expect(e.asked[0]).toContain("ENOSPC");
    await say(null);
    expect(e.asked).toHaveLength(1);
    await say("EROFS: read-only file system");
    expect(e.asked).toHaveLength(2);
  });
});

describe("sessions and automations that can't be read", () => {
  it("are said once for each, also after a start, with where they are", async () => {
    await launch();
    const say = async (what: string, ids: string[]) => {
      e.host!.emit("message", { t: "unread", what, ids, where: "/data/there" });
      await new Promise((r) => setTimeout(r, 0));
    };
    e.asked.length = 0;
    await say("sessions", ["s1", "s2"]);
    expect(e.asked).toHaveLength(1);
    expect(e.asked[0]).toContain("2 Code sessions couldn’t be read");
    expect(e.asked[0]).toContain("/data/there");
    await launch();
    e.asked.length = 0;
    await say("sessions", ["s1", "s2"]);
    expect(e.asked).toHaveLength(0);
    await say("sessions", ["s1", "s3"]);
    await say("automations", ["s1"]);
    expect(e.asked).toHaveLength(2);
    expect(e.asked[0]).toContain("A Code session couldn’t be read");
    expect(e.asked[1]).toContain("An automation couldn’t be read");
  });
});

describe("quitting", () => {
  it.each([
    ["once the sessions are written", true],
    ["after two seconds when the host doesn't answer", false],
  ])("ends the agent's process %s", async (_, answers) => {
    await launch();
    vi.useFakeTimers();
    try {
      e.killed = 0;
      const stopped = stop();
      const asked = e.host!.got.at(-1)!;
      expect(asked.t).toBe("close");
      await vi.advanceTimersByTimeAsync(1_900);
      expect(e.killed).toBe(0);
      if (answers) e.host!.emit("message", { t: "reply", id: asked.id, ok: true, value: null });
      else await vi.advanceTimersByTimeAsync(100);
      await stopped;
      expect(e.killed).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
