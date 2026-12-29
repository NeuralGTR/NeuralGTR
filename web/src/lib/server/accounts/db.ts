import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";

import { MIGRATIONS, migrate, TABLES } from "./schema";
import { sealPlainTotpSecrets } from "./totp";

/**
 * The account database: Postgres (docs/product/accounts.md#database). It holds accounts, sessions, invites,
 * usage counters, admin settings, the audit log, shared chats (encrypted, docs/product/sharing.md), and
 * signed-in users' synced data (encrypted per user, docs/product/sync.md). The schema is in `schema.ts`.
 *
 * - `NEURALGTR_DATABASE_URL` (or `DATABASE_URL`): a Postgres server, e.g. a hosted one such as Neon
 *   or Supabase, or a Postgres container. This is what servers use.
 * - Without it: PGlite, the same Postgres built into the process, stored in the folder
 *   `NEURALGTR_DB` (default `web/.data/pglite`; `memory://` keeps it in memory, as tests do). Local
 *   development needs nothing installed. PGlite serves one process only (`holdFolder` refuses a second),
 *   so a server whose product and admin console run as two processes needs the URL.
 *
 * Queries are written with `?` placeholders; they become `$1, $2, ...` here.
 */

export type Row = Record<string, unknown>;

interface Conn {
  query(text: string, params: unknown[]): Promise<{ rows: Row[]; rowCount: number }>;
  exec(sql: string): Promise<void>;
}

interface Database extends Conn {
  kind: "postgres" | "pglite";
  transaction<T>(fn: (c: Conn) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// int8 (COUNT, SUM of integers, BIGINT columns) and numeric (SUM of BIGINT) as JS numbers: every value
// here is a count or a millisecond time, far below 2^53.
const INT8 = 20;
const NUMERIC = 1700;
const toNumber = (v: string) => Number(v);

async function openPostgres(url: string): Promise<Database> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.NEURALGTR_DATABASE_POOL) || 5,
    types: {
      getTypeParser: ((oid: number, format?: "text" | "binary") =>
        oid === INT8 || oid === NUMERIC ? toNumber : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
    },
  });
  // An idle client losing its connection (a hosted database restarting) must not crash the server.
  pool.on("error", (e) => console.error("Postgres:", e.message));
  const wrap = (c: { query: typeof pool.query }): Conn => ({
    query: async (text, params) => {
      const r = await c.query(text, params);
      return { rows: r.rows as Row[], rowCount: r.rowCount ?? 0 };
    },
    exec: async (sql) => {
      await c.query(sql);
    },
  });
  return {
    kind: "postgres",
    ...wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(wrap(client as unknown as { query: typeof pool.query }));
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/**
 * Keeps other processes out of a PGlite folder while this one has it open. PGlite doesn't: two at once write over each
 * other's log, and the folder doesn't open again after a restart. An open SQLite transaction on a file beside the folder is
 * a lock of the system's, so it is gone with its process, however that ends. Returns what lets go of it.
 */
async function holdFolder(dir: string): Promise<() => void> {
  const { DatabaseSync } = await import("node:sqlite");
  const lock = new DatabaseSync(`${dir}.lock`);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (e) {
    lock.close();
    const { errcode } = e as { errcode?: number };
    if (errcode !== 5) throw e; // SQLITE_BUSY
    throw new Error(`The database in ${dir} is open in another process (another server, a script). Stop that one first, or give this one its own folder with NEURALGTR_DB.`);
  }
  return () => lock.close();
}

/** A test may only open a database in memory or in the system's temporary folder, never one with somebody's data in it. */
function refuseRealDataInTests(url: string, dir: string) {
  if (!process.env.VITEST || (!url && (dir === "memory://" || resolve(dir).startsWith(resolve(tmpdir()) + sep)))) return;
  throw new Error('A test tried to open a real database. Set NEURALGTR_DB to "memory://" or a temporary folder, and no NEURALGTR_DATABASE_URL.');
}

async function openPglite(dir: string): Promise<Database> {
  const { PGlite, types } = await import("@electric-sql/pglite");
  if (dir !== "memory://") mkdirSync(dir, { recursive: true });
  const letGo = dir === "memory://" ? () => {} : await holdFolder(dir);
  const db = await PGlite.create({
    ...(dir === "memory://" ? {} : { dataDir: dir }),
    parsers: { [types.INT8]: toNumber, [types.NUMERIC]: toNumber },
  }).catch((e: unknown) => {
    letGo();
    throw e;
  });
  // PGlite is one connection: while a transaction runs, other queries wait for it instead of
  // landing inside it.
  let lock: Promise<unknown> = Promise.resolve();
  const exclusive = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = lock.then(fn, fn);
    lock = run.catch(() => {});
    return run;
  };
  const wrap = (c: Pick<typeof db, "query" | "exec">): Conn => ({
    query: async (text, params) => {
      const r = await c.query<Row>(text, params);
      return { rows: r.rows, rowCount: r.affectedRows ?? 0 };
    },
    exec: async (sql) => {
      await c.exec(sql);
    },
  });
  const direct = wrap(db);
  return {
    kind: "pglite",
    query: (text, params) => exclusive(() => direct.query(text, params)),
    exec: (sql) => exclusive(() => direct.exec(sql)),
    transaction: (fn) => exclusive(() => db.transaction((tx) => fn(wrap(tx)))),
    close: () => db.close().finally(letGo),
  };
}

export const databaseUrl = () => process.env.NEURALGTR_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim() || "";
export const pgliteDir = () => process.env.NEURALGTR_DB?.trim() || `${process.cwd()}/.data/pglite`;

async function open(): Promise<Database> {
  const url = databaseUrl();
  refuseRealDataInTests(url, pgliteDir());
  const d = url ? await openPostgres(url) : await openPglite(pgliteDir());
  try {
    await d.transaction(async (c) => {
      await migrate(c);
      await sealPlainTotpSecrets(c);
    });
  } catch (e) {
    await d.close().catch(() => {});
    throw e;
  }
  return d;
}

// One database per server process, kept across dev-server hot reloads.
const g = globalThis as unknown as { __neuralgtrPostgres?: Promise<Database>; __neuralgtrSchema?: number };

function database(): Promise<Database> {
  const retry = (e: unknown): never => {
    g.__neuralgtrPostgres = undefined; // try again on the next request
    throw e;
  };
  if (!g.__neuralgtrPostgres) {
    g.__neuralgtrPostgres = open().catch(retry);
    g.__neuralgtrSchema = MIGRATIONS.length;
  } else if ((g.__neuralgtrSchema ?? 0) < MIGRATIONS.length) {
    // A hot reload brought code with new migrations into a process that opened the database
    // before them (dev server): apply them now instead of failing on missing columns. Only ever
    // forward: a stale copy of this module from before the reload (a timer still running old
    // code) uses the open database as it is. If migrating fails, the open database stays: dropping
    // it without closing leaked every PGlite file handle on each try, until spawn failed (EBADF).
    const opened = g.__neuralgtrPostgres;
    const before = g.__neuralgtrSchema;
    g.__neuralgtrSchema = MIGRATIONS.length;
    const migrated = opened.then(async (d) => {
      await d.transaction((c) => migrate(c));
      return d;
    });
    g.__neuralgtrPostgres = migrated;
    migrated.catch(() => {
      if (g.__neuralgtrPostgres !== migrated) return;
      g.__neuralgtrPostgres = opened;
      g.__neuralgtrSchema = before;
    });
  }
  return g.__neuralgtrPostgres;
}

/** The connection of the transaction this code runs in, if any. */
const current = new AsyncLocalStorage<Conn>();
const conn = async (): Promise<Conn> => current.getStore() ?? (await database());

const converted = new Map<string, string>();

/** `?` placeholders to `$1, $2, ...`, leaving quoted strings and identifiers alone. */
export function toPositional(sql: string): string {
  const hit = converted.get(sql);
  if (hit) return hit;
  let out = "";
  let n = 0;
  let quote: string | null = null;
  for (const ch of sql) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else out += ch === "?" ? `$${++n}` : ch;
  }
  converted.set(sql, out);
  return out;
}

const query = async (sql: string, args: unknown[]) => (await conn()).query(toPositional(sql), args);

/** Every row. */
export async function all<T = Row>(sql: string, ...args: unknown[]): Promise<T[]> {
  return (await query(sql, args)).rows as T[];
}

/** The first row, or undefined. */
export async function get<T = Row>(sql: string, ...args: unknown[]): Promise<T | undefined> {
  return (await query(sql, args)).rows[0] as T | undefined;
}

/** Runs a write; returns how many rows it changed. */
export async function run(sql: string, ...args: unknown[]): Promise<number> {
  return (await query(sql, args)).rowCount;
}

/** `SELECT COUNT(*) AS n ...` as a number. */
export async function count(sql: string, ...args: unknown[]): Promise<number> {
  return Number((await get<{ n: number }>(sql, ...args))?.n ?? 0);
}

/**
 * Runs `fn` in a transaction (all of it or none). Every query `fn` makes, however deep, uses the
 * transaction's connection; a transaction inside another one joins it.
 */
export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (current.getStore()) return fn();
  return (await database()).transaction((c) => current.run(c, fn));
}

/** Which database this process uses: a Postgres server, or the built-in PGlite. */
export const databaseKind = async () => (await database()).kind;

/** Closes the connection (scripts, tests). */
export async function closeDatabase() {
  const d = g.__neuralgtrPostgres;
  g.__neuralgtrPostgres = undefined;
  g.__neuralgtrSchema = undefined;
  if (d) await (await d).close();
}

/** Tests: an empty in-memory database (made once per test file, emptied between tests). */
export async function resetDatabaseForTests(): Promise<void> {
  if (!g.__neuralgtrPostgres) {
    process.env.NEURALGTR_DB = "memory://";
    delete process.env.NEURALGTR_DATABASE_URL;
    delete process.env.DATABASE_URL;
  }
  const d = await database();
  await d.exec(`TRUNCATE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`);
}
