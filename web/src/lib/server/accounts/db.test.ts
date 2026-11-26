import { afterEach, describe, expect, it } from "vitest";

import { get, resetDatabaseForTests, run } from "./db";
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
