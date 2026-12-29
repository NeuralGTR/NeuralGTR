import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { normalizeConnection } from "@/lib/models/providers";

import { openStorage } from "./storage";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "storage-"));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

it("says once that nothing can be saved, tries again by itself, and says when it is saved", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const file = path.join(dir, "chats.db");
  const heard: (string | null)[] = [];
  const kept = openStorage(file, (e) => void heard.push(e));
  // The file refuses every write, as it does on a full disk.
  const other = new DatabaseSync(file);
  other.exec("CREATE TRIGGER full BEFORE INSERT ON local BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  const saved = () => other.prepare("SELECT value FROM local WHERE key = 'chat'").get()?.value;

  kept.local.setItem("chat", "Hello");
  vi.advanceTimersByTime(20_000);
  expect(heard).toEqual(["database or disk is full"]);
  expect(saved()).toBeUndefined();

  other.exec("DROP TRIGGER full");
  vi.advanceTimersByTime(5000);
  expect(saved()).toBe("Hello");
  expect(heard).toEqual(["database or disk is full", null]);
  other.close();
  kept.close();
});

const KEY = "sk-ant-MADEUP0123456789";
const onDisk = () => readdirSync(dir).some((f) => readFileSync(path.join(dir, f)).includes(KEY));

/** The native app's host (desktop/src/app-host/held-keys.ts): it has the keys until it quits; `takes` says whether the keychain does. */
function hostWith(keychain: boolean, takes = keychain) {
  const host = { keychain, takes, sealed: true, keys: { providers: null as string | null, search: null as string | null }, vault: null as string | null };
  const call = async (channel: string, arg?: { value: string | null; search: string | null }) => {
    if (channel === "agent:providers-get") return { ok: true, value: { ...host.keys, keychain, held: { sealed: host.sealed } } };
    host.keys = { providers: arg!.value, search: arg!.search };
    host.sealed = host.takes;
    if (host.takes) host.vault = JSON.stringify(host.keys);
    return { ok: true, value: { sealed: host.sealed } };
  };
  return Object.assign(host, { call });
}

/** The app's own code for provider keys, over this storage, as the chats' thread has it from its start. */
async function providers(local: Storage, host: ReturnType<typeof hostWith>) {
  vi.resetModules();
  vi.stubGlobal("window", { localStorage: local, neuralgtrDesktop: { call: host.call } });
  const keys = await import("@/lib/desktop/device-keys");
  await keys.deviceKeysReady();
  vi.advanceTimersByTime(1000);
  return { ...(await import("@/lib/models/device-providers")), unsealed: keys.deviceKeysUnsealed };
}

const connection = () => normalizeConnection({ kind: "anthropic", key: KEY });

/** As an earlier build left it, with the key in the log beside the file too. */
function leftByAnEarlierBuild(file: string) {
  openStorage(file).close();
  const old = new DatabaseSync(file);
  const put = old.prepare("INSERT INTO local (key, value) VALUES (?, ?)");
  put.run("neuralgtr.providers.v1", JSON.stringify([connection()]));
  put.run("chat", "Hello");
  old.close();
  expect(onDisk()).toBe(true);
}

it.each([[false, false], [true, false]])("writes down no key that the keychain (there: %s) doesn't take, and has it until the app quits", async (keychain, takes) => {
  const file = path.join(dir, "chats.db");
  const host = hostWith(keychain, takes);
  const kept = openStorage(file);
  const p = await providers(kept.local, host);
  expect(await p.unsealed()).toBe(false);
  p.setDeviceConnections([connection()]);
  expect(await p.unsealed()).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(onDisk()).toBe(false);
  kept.close();
  expect(onDisk()).toBe(false);

  // The chats' thread starts again, as on signing in, while the app runs on.
  const again = openStorage(file);
  const q = await providers(again.local, host);
  expect(q.deviceConnections()).toMatchObject([{ key: KEY }]);
  expect(await q.unsealed()).toBe(true);
  again.close();
  expect(onDisk()).toBe(false);
  vi.unstubAllGlobals();
});

it.each([[true], [false]])("overwrites a key that an earlier build wrote down once the host has it (keychain: %s), and only that", async (keychain) => {
  const file = path.join(dir, "chats.db");
  leftByAnEarlierBuild(file);
  const host = hostWith(keychain);
  const kept = openStorage(file);
  const p = await providers(kept.local, host);
  expect(p.deviceConnections()).toMatchObject([{ key: KEY }]);
  expect(await p.unsealed()).toBe(!keychain);
  expect(host.vault !== null).toBe(keychain);
  // Also while the file is still open: its log is there too.
  expect(onDisk()).toBe(false);
  expect(kept.local.getItem("chat")).toBe("Hello");
  kept.close();
  expect(onDisk()).toBe(false);
  vi.unstubAllGlobals();
});

it("leaves the earlier copy where the keychain refuses, until it takes the key or the user changes it", async () => {
  const file = path.join(dir, "chats.db");
  leftByAnEarlierBuild(file);
  // Twice in one run of the app: the second start of the thread must not take the copy for a moved one.
  const refusing = hostWith(true, false);
  for (let n = 0; n < 2; n++) {
    const kept = openStorage(file);
    const p = await providers(kept.local, refusing);
    expect(p.deviceConnections()).toMatchObject([{ key: KEY }]);
    expect(await p.unsealed()).toBe(true);
    kept.close();
    expect(onDisk()).toBe(true);
  }
  // Removed by the user: it must not come back at the next start.
  const kept = openStorage(file);
  (await providers(kept.local, refusing)).setDeviceConnections([]);
  kept.close();
  expect(onDisk()).toBe(false);

  rmSync(file);
  leftByAnEarlierBuild(file);
  const taking = hostWith(true);
  const last = openStorage(file);
  await providers(last.local, taking);
  last.close();
  expect(taking.vault).not.toBeNull();
  expect(onDisk()).toBe(false);
  vi.unstubAllGlobals();
});

it("tries again to empty the file's log while something else reads there", async () => {
  const file = path.join(dir, "chats.db");
  leftByAnEarlierBuild(file);
  const kept = openStorage(file);
  const other = new DatabaseSync(file);
  other.exec("BEGIN");
  other.prepare("SELECT count(*) FROM local").get();
  await providers(kept.local, hostWith(false));
  expect(onDisk()).toBe(true);
  other.exec("COMMIT");
  vi.advanceTimersByTime(5000);
  expect(onDisk()).toBe(false);
  other.close();
  kept.close();
  vi.unstubAllGlobals();
});
