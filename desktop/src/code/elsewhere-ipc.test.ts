/** IPC contracts of projects on other computers, through the raw messages the page sends; the connection is stood in for. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, expect, it, vi } from "vitest";

const e = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  answer: 0,
  dialogs: [] as { message: string; detail: string }[],
  state: { status: "asking", attempt: 1, plan: { platform: "linux", arch: "x64", node: "24.0.0", dir: "/home/me/x", size: 4e6, version: "0.0.0" } } as unknown,
  did: [] as unknown[],
}));
vi.mock("../app-host/system", () => ({
  ipcMain: { handle: (c: string, f: (e: unknown, a: unknown) => unknown) => e.handlers.set(c, f), on: vi.fn() },
  app: { getPath: () => e.userData, getVersion: () => "0.0.0", isPackaged: true, on: vi.fn(), getPreferredSystemLanguages: () => ["en-US"] },
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showMessageBox: async (o: { message: string; detail: string }) => {
      e.dialogs.push(o);
      return { response: e.answer };
    },
  },
}));
vi.mock("./elsewhere.js", async (real) => ({
  ...(await real<object>()),
  connectElsewhere: (o: { target: unknown; onState: (s: unknown) => void }) => {
    e.did.push(["connect", o.target]);
    o.onState(e.state);
    return {
      state: () => e.state,
      install: () => e.did.push("install"),
      send: (m: unknown) => e.did.push(["send", m]),
      ask: async (c: string, a: { path: string }) => (e.did.push([c, a]), c === "elsewhere:look" ? { path: a.path.replace("~", "/home/me"), home: "/home/me", parent: "/", folders: ["a"], more: false } : { id: "p" }),
      retry: () => {},
      close: () => e.did.push("close"),
    };
  },
}));
const { installElsewhere } = await import("./elsewhere-ipc");
const { APP_ORIGIN } = await import("../policy");

let page: { isDestroyed: () => boolean; getURL: () => string; send: ReturnType<typeof vi.fn>; on: ReturnType<typeof vi.fn>; once: ReturnType<typeof vi.fn> };
const invoke = async (channel: string, arg: unknown = {}, url = `${APP_ORIGIN}/app`) => (await e.handlers.get(channel)!({ senderFrame: { url }, sender: page }, arg)) as { ok: boolean; value?: unknown; error?: string };
const devbox = { kind: "ssh", host: "devbox" };

beforeEach(() => {
  e.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-els-"));
  mkdirSync(path.join(e.userData, "cli"));
  writeFileSync(path.join(e.userData, "cli", "ngtr.cjs"), "x");
  Object.defineProperty(process, "resourcesPath", { value: e.userData, configurable: true });
  e.answer = 0;
  e.did.length = e.dialogs.length = 0;
  e.handlers.clear();
  page = { isDestroyed: () => false, getURL: () => `${APP_ORIGIN}/app`, send: vi.fn(), on: vi.fn(), once: vi.fn() };
  installElsewhere();
});

it("answers only the app's page, on every channel", async () => {
  for (const c of e.handlers.keys()) await expect(invoke(c, { target: devbox }, "https://example.com/")).rejects.toThrow("Not allowed.");
  expect(e.did).toEqual([]);
});

it("connects to a checked computer only", async () => {
  for (const target of [null, { kind: "ssh", host: "-oProxyCommand=x" }, { kind: "ssh", host: "a b" }, { kind: "wsl", distro: "-x" }]) expect((await invoke("elsewhere:connect", { target })).ok).toBe(false);
  expect(e.did).toEqual([]);
  expect((await invoke("elsewhere:connect", { target: devbox })).ok).toBe(true);
  expect(page.send).toHaveBeenCalledWith("elsewhere:state", { target: devbox, state: e.state });
});

it("installs only after the system's own question, which says what and where", async () => {
  await invoke("elsewhere:connect", { target: devbox });
  expect((await invoke("elsewhere:install", { yes: true })).value).toBe(false);
  expect(e.did).not.toContain("install");
  expect(e.dialogs[0].message).toContain("devbox");
  expect(e.dialogs[0].detail).toContain("/home/me/x");
  e.answer = 1;
  await invoke("elsewhere:install");
  expect(e.did).toContain("install");
});

it("opens a folder only after the system's own question, which names the real path", async () => {
  await invoke("elsewhere:connect", { target: devbox });
  expect((await invoke("elsewhere:open-folder", { path: "~/a" })).value).toBeNull();
  expect(e.dialogs[0].message).toContain("/home/me/a");
  expect(e.did).not.toContainEqual(["elsewhere:open", { path: "/home/me/a" }]);
  e.answer = 1;
  expect((await invoke("elsewhere:open-folder", { path: "~/a" })).value).toEqual({ id: "p" });
  expect(e.did).toContainEqual(["elsewhere:open", { path: "/home/me/a" }]);
});

it("gives each window its own connection, closed with it", async () => {
  await invoke("elsewhere:connect", { target: devbox });
  const first = page;
  page = { ...page, on: vi.fn(), once: vi.fn() };
  expect((await invoke("elsewhere:send", { message: {} })).ok).toBe(false);
  (first.on.mock.calls.find((c) => c[0] === "did-navigate")![1] as () => void)();
  expect(e.did).toContain("close");
});
