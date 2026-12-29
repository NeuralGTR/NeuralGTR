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

/** The app's own code for provider keys, over this storage, on a computer with a keychain or without. */
async function providers(local: Storage, keychain: boolean) {
  vi.resetModules();
  const call = async (channel: string) => ({ ok: true, value: channel === "agent:providers-get" ? { providers: null, search: null, keychain } : true });
  vi.stubGlobal("window", { localStorage: local, neuralgtrDesktop: { call } });
  const keys = await import("@/lib/desktop/device-keys");
  await keys.deviceKeysReady();
  return { ...(await import("@/lib/models/device-providers")), unsealed: keys.deviceKeysUnsealed() };
}

it("never writes down a provider's key that no keychain can seal, and has it until it closes", async () => {
  const file = path.join(dir, "chats.db");
  const kept = openStorage(file);
  const p = await providers(kept.local, false);
  expect(p.unsealed).toBe(true);
  p.setDeviceConnections([normalizeConnection({ kind: "anthropic", key: KEY })]);
  kept.local.setItem("chat", "Hello");
  vi.advanceTimersByTime(1000);
  expect(p.deviceConnections()).toMatchObject([{ key: KEY }]);
  expect(onDisk()).toBe(false);
  kept.close();
  expect(onDisk()).toBe(false);

  const again = openStorage(file);
  expect(again.local.getItem("chat")).toBe("Hello");
  expect((await providers(again.local, false)).deviceConnections()).toEqual([]);
  again.close();
  vi.unstubAllGlobals();
});

it("takes a key that an earlier build wrote down out of the file, and still has it", async () => {
  const file = path.join(dir, "chats.db");
  openStorage(file).close();
  const old = new DatabaseSync(file);
  old.prepare("INSERT INTO local (key, value) VALUES (?, ?)").run("neuralgtr.providers.v1", JSON.stringify([normalizeConnection({ kind: "anthropic", key: KEY })]));
  old.close();
  expect(onDisk()).toBe(true);

  const kept = openStorage(file);
  expect((await providers(kept.local, false)).deviceConnections()).toMatchObject([{ key: KEY }]);
  kept.close();
  expect(onDisk()).toBe(false);
  vi.unstubAllGlobals();
});
