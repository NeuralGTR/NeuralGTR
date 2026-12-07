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
  net: { fetch: () => Promise.reject(new Error("offline")) },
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
