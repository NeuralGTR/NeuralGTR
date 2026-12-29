import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDatabase, get, resetDatabaseForTests, run } from "./db";
import { MIGRATIONS } from "./schema";

const g = globalThis as unknown as { __neuralgtrSchema?: number };

describe("one database per process across dev-server reloads", () => {
  afterEach(async () => {
    await run("UPDATE schema_version SET version = ?", MIGRATIONS.length);
    g.__neuralgtrSchema = MIGRATIONS.length;
  });

  it("a stale copy of the code keeps using the open database instead of reopening it", async () => {
    await resetDatabaseForTests();
    // A newer copy of the code (after a hot reload) opened the database and migrated it past this copy's
    // migrations; a timer from before the reload still runs this older copy.
    await run("UPDATE schema_version SET version = ?", MIGRATIONS.length + 1);
    g.__neuralgtrSchema = MIGRATIONS.length + 1;
    // Lives only in this PGlite instance: it is gone if the database is dropped and opened again.
    await run("CREATE TEMP TABLE IF NOT EXISTS marker (n INTEGER)");
    await run("INSERT INTO marker VALUES (1)");

    for (let i = 0; i < 3; i++) await expect(get<{ n: number }>("SELECT n FROM marker")).resolves.toEqual({ n: 1 });
  });
});

describe("whose database is opened", () => {
  beforeEach(closeDatabase);
  afterEach(async () => {
    await closeDatabase();
    vi.unstubAllEnvs();
  });

  it("a test never opens a real one: not the default folder, another one or a server", async () => {
    const folder = path.join(process.cwd(), "no-such-data", "pglite");
    for (const [dir, url] of [["", ""], [folder, ""], [path.join(tmpdir(), "..", "pglite"), ""], ["memory://", "postgres://127.0.0.1:1/x"]]) {
      vi.stubEnv("NEURALGTR_DB", dir);
      vi.stubEnv("NEURALGTR_DATABASE_URL", url);
      await expect(get("SELECT 1 AS n"), `${dir} ${url}`).rejects.toThrow("A test tried to open a real database");
    }
    expect(existsSync(path.dirname(folder))).toBe(false);
  });

  it("a folder another process has open is refused, and opens once that process is gone", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "neuralgtr-db-"));
    const dir = path.join(root, "pglite");
    const hold = `const l = new (require("node:sqlite").DatabaseSync)(process.argv[1]); l.exec("BEGIN EXCLUSIVE"); console.log("held"); setInterval(() => {}, 1000);`;
    const other = spawn(process.execPath, ["-e", hold, `${dir}.lock`]);
    try {
      await once(other.stdout, "data");
      vi.stubEnv("NEURALGTR_DB", dir);
      await expect(get("SELECT 1 AS n")).rejects.toThrow("is open in another process");
      expect(existsSync(path.join(dir, "PG_VERSION"))).toBe(false);
      other.kill("SIGKILL");
      await once(other, "exit");
      await expect(get("SELECT 1 AS n")).resolves.toEqual({ n: 1 });
      await closeDatabase();
      // Closing lets go of it for the next one.
      await expect(get("SELECT 1 AS n")).resolves.toEqual({ n: 1 });
    } finally {
      other.kill("SIGKILL");
      await closeDatabase();
      rmSync(root, { recursive: true, force: true });
    }
    // It makes a real database on the disk, which takes seconds on a busy computer.
  }, 30_000);
});
