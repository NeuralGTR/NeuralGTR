/**
 * Copies an account database from the old SQLite file into Postgres, once (docs/product/accounts.md#database).
 *
 *   cd web
 *   NEURALGTR_DATABASE_URL=postgres://... node scripts/sqlite-to-postgres.mts .data/neuralgtr.db
 *   node scripts/sqlite-to-postgres.mts .data/neuralgtr.db          # into the local PGlite folder instead
 *
 * It creates the schema if needed, refuses to run if the target already has accounts, and copies
 * every table in one transaction (all or nothing). Encrypted columns are copied as they are, so keep
 * the same NEURALGTR_DATA_KEY (or `.data/data.key`). The SQLite file is only read.
 */
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";

import { migrate, TABLES, type MigrationConn } from "../src/lib/server/accounts/schema.ts";

type Row = Record<string, unknown>;
interface Target extends MigrationConn {
  query(text: string, params?: unknown[]): Promise<{ rows: Row[] }>;
  close(): Promise<void>;
}

const file = process.argv[2];
if (!file || !existsSync(file)) {
  console.error("Usage: node scripts/sqlite-to-postgres.mts path/to/neuralgtr.db");
  process.exit(1);
}

async function connect(): Promise<Target> {
  const url = process.env.NEURALGTR_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (url) {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    return {
      query: async (text, params) => ({ rows: (await client.query(text, params)).rows }),
      exec: async (sql) => void (await client.query(sql)),
      close: () => client.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.NEURALGTR_DB?.trim() || `${process.cwd()}/.data/pglite`;
  const db = await PGlite.create({ dataDir: dir });
  console.log(`No NEURALGTR_DATABASE_URL: writing to PGlite in ${dir}`);
  return {
    query: async (text, params) => ({ rows: (await db.query<Row>(text, params)).rows }),
    exec: async (sql) => void (await db.exec(sql)),
    close: () => db.close(),
  };
}

const source = new DatabaseSync(file, { readOnly: true });
const sourceTables = new Set(
  (source.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name),
);
const target = await connect();

try {
  await target.exec("BEGIN");
  await migrate(target);
  const existing = await target.query("SELECT COUNT(*)::int AS n FROM users");
  if (Number(existing.rows[0].n) > 0) throw new Error("The Postgres database already has accounts; nothing was copied.");

  for (const table of TABLES) {
    if (!sourceTables.has(table)) continue;
    // Only the columns both sides have (an old SQLite file may lack newer ones; defaults fill them).
    const want = new Set(
      (
        await target.query("SELECT column_name FROM information_schema.columns WHERE table_name = $1", [table])
      ).rows.map((r) => String(r.column_name)),
    );
    const cols = (source.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
      .map((c) => c.name)
      .filter((c) => want.has(c));
    const rows = source.prepare(`SELECT ${cols.join(", ")} FROM ${table}`).all() as Row[];
    const list = cols.map((c) => `"${c}"`).join(", ");
    for (const row of rows) {
      const values = cols.map((c) => (typeof row[c] === "bigint" ? Number(row[c]) : row[c]));
      await target.query(
        `INSERT INTO ${table} (${list}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
        values,
      );
    }
    console.log(`${table}: ${rows.length}`);
  }
  // The audit log's ids were copied as they were; new entries continue after the highest.
  await target.query("SELECT setval(pg_get_serial_sequence('audit', 'id'), COALESCE((SELECT MAX(id) FROM audit), 0) + 1, false)");
  await target.exec("COMMIT");
  console.log("Done.");
} catch (e) {
  await target.exec("ROLLBACK").catch(() => {});
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await target.close();
  source.close();
}
