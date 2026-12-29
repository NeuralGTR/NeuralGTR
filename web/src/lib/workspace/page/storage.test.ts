import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
