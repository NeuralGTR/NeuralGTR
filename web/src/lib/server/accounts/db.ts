import "server-only";

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * The account database: one SQLite file (Node's built-in `node:sqlite`, no extra package),
 * `NEURALGTR_DB` (default `web/.data/neuralgtr.db`; `:memory:` in tests). It holds accounts,
 * sessions, invites, usage counters, admin settings, the audit log, the chats people chose
 * to share (encrypted, docs/sharing.md), and signed-in users' synced chats, projects, memories and
 * settings (encrypted per user, docs/sync.md). Schema changes are numbered migrations below,
 * tracked with SQLite's `user_version`; add a new one, never edit an old one.
 */

const MIGRATIONS: string[] = [
  // 1: accounts, sessions, invites, password resets, usage, settings, audit log.
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    suspended_reason TEXT NOT NULL DEFAULT '',
    totp_secret TEXT,
    totp_pending TEXT,
    totp_last_step INTEGER NOT NULL DEFAULT 0,
    recovery_codes TEXT NOT NULL DEFAULT '[]',
    daily_limit INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    password_changed_at INTEGER,
    last_login_at INTEGER,
    last_seen_at INTEGER
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,               -- SHA-256 of the cookie token; the token itself is never stored
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'session' CHECK (kind IN ('session', 'mfa')),
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE invites (
    code TEXT PRIMARY KEY,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    max_uses INTEGER NOT NULL DEFAULT 1,
    uses INTEGER NOT NULL DEFAULT 0,
    revoked INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE password_resets (
    id TEXT PRIMARY KEY,               -- SHA-256 of the link token
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE usage (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day TEXT NOT NULL,                 -- UTC, YYYY-MM-DD
    model TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day, model)
  );
  CREATE INDEX usage_day ON usage(day);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor_id TEXT,
    target_id TEXT,
    action TEXT NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX audit_target ON audit(target_id);
  CREATE INDEX audit_at ON audit(at);
  `,
  // 2: shared and group chats (docs/sharing.md). Titles and messages are AES-256-GCM encrypted
  // (lib/server/sharing/crypto.ts); ids, membership and times are plain so they can be queried.
  `
  CREATE TABLE shared_chats (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,                -- encrypted
    link_hash TEXT UNIQUE,              -- SHA-256 of the read-only link token; NULL = no link
    link_token TEXT,                    -- the token itself, encrypted, so the owner can copy it again
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
    removed_reason TEXT NOT NULL DEFAULT '',
    next_seq INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX shared_chats_owner ON shared_chats(owner_id);
  CREATE TABLE shared_members (
    chat_id TEXT NOT NULL REFERENCES shared_chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, user_id)
  );
  CREATE INDEX shared_members_user ON shared_members(user_id);
  CREATE TABLE shared_messages (
    chat_id TEXT NOT NULL REFERENCES shared_chats(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    data TEXT NOT NULL,                 -- encrypted JSON of the message
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, id)
  );
  CREATE INDEX shared_messages_seq ON shared_messages(chat_id, seq);
  CREATE TABLE reports (
    id TEXT PRIMARY KEY,
    chat_id TEXT REFERENCES shared_chats(id) ON DELETE SET NULL,
    message_id TEXT,
    reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reporter_ip TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    snapshot TEXT NOT NULL DEFAULT '',  -- encrypted copy of what was reported
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    resolution TEXT NOT NULL DEFAULT '',
    resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE INDEX reports_status ON reports(status, created_at);
  `,
  // 3: which surface a session belongs to (docs/services.md): product sign-ins ('app') and
  // admin console sign-ins ('admin') are separate, so a product session never opens the console.
  `
  ALTER TABLE sessions ADD COLUMN surface TEXT NOT NULL DEFAULT 'app' CHECK (surface IN ('app', 'admin'));
  `,
  // 4: account sync (docs/sync.md): chats, projects, memories and settings, one encrypted row each.
  // Each user's rows are encrypted with that user's own key (data_key), itself encrypted with
  // NEURALGTR_DATA_KEY; deleting the user deletes the key and the rows.
  `
  ALTER TABLE users ADD COLUMN data_key TEXT;
  ALTER TABLE users ADD COLUMN sync_rev INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE sync_items (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('conversation', 'project', 'memory', 'settings')),
    id TEXT NOT NULL,
    rev INTEGER NOT NULL,               -- the user's sync_rev when this row was written
    stamp INTEGER NOT NULL,             -- when the client changed it (last edit wins)
    deleted INTEGER NOT NULL DEFAULT 0, -- a deletion, kept so other devices delete it too
    data TEXT NOT NULL DEFAULT '',      -- encrypted JSON; '' when deleted
    PRIMARY KEY (user_id, kind, id)
  );
  CREATE INDEX sync_items_rev ON sync_items(user_id, rev);
  `,
  // 5: bring your own model (docs/providers.md): provider connections kept in the account. The API
  // key is encrypted with the user's own key (as sync rows are) and never sent back to the browser.
  `
  CREATE TABLE provider_keys (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('openai', 'anthropic', 'openrouter', 'custom')),
    label TEXT NOT NULL,
    base_url TEXT NOT NULL,
    models TEXT NOT NULL DEFAULT '[]',  -- JSON list of model ids to show; [] = all
    key TEXT NOT NULL,                  -- encrypted
    key_hint TEXT NOT NULL DEFAULT '',  -- last four characters, shown in Settings
    headers TEXT NOT NULL,              -- encrypted JSON of extra request headers
    header_names TEXT NOT NULL DEFAULT '[]', -- their names, shown in Settings
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  `,
  // 6: more provider presets (DeepSeek, Gemini, xAI). The kind is checked in code
  // (normalizeConnection), so the table drops its fixed list rather than growing it with each preset.
  `
  CREATE TABLE provider_keys_new (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    base_url TEXT NOT NULL,
    models TEXT NOT NULL DEFAULT '[]',
    key TEXT NOT NULL,
    key_hint TEXT NOT NULL DEFAULT '',
    headers TEXT NOT NULL,
    header_names TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  INSERT INTO provider_keys_new SELECT user_id, id, kind, label, base_url, models, key, key_hint, headers, header_names, created_at FROM provider_keys;
  DROP TABLE provider_keys;
  ALTER TABLE provider_keys_new RENAME TO provider_keys;
  `,
  // 7: passkeys (WebAuthn, docs/accounts.md#passkeys). Only the public key is stored; the private key
  // never leaves the person's device or password manager. Challenges are one-time and short-lived, and
  // each session records how it signed in (the admin console wants a strong method).
  `
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,                -- credential id (base64url)
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key TEXT NOT NULL,           -- COSE public key (base64url)
    counter INTEGER NOT NULL DEFAULT 0, -- signature counter, checked on every sign-in
    transports TEXT NOT NULL DEFAULT '[]',
    name TEXT NOT NULL DEFAULT '',
    device_type TEXT NOT NULL DEFAULT 'singleDevice',
    backed_up INTEGER NOT NULL DEFAULT 0,
    rp_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  CREATE TABLE auth_challenges (
    id TEXT PRIMARY KEY,                -- SHA-256 of the cookie token
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
    challenge TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  ALTER TABLE sessions ADD COLUMN method TEXT NOT NULL DEFAULT '';
  `,
];

const version = (db: DatabaseSync) => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

/**
 * Applies the migrations a database has not had yet, each in its own transaction. Several
 * processes may open the file at once (the product and the admin console, docs/services.md), so
 * each step takes the write lock first and re-reads the version under it.
 */
export function migrate(db: DatabaseSync): void {
  while (version(db) < MIGRATIONS.length) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const v = version(db);
      if (v < MIGRATIONS.length) {
        db.exec(MIGRATIONS[v]);
        db.exec(`PRAGMA user_version = ${v + 1}`);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}

export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // WAL: readers don't block the writer; foreign keys so deleting a user deletes their sessions.
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db);
  return db;
}

// One connection per server process, kept across dev-server hot reloads.
const globalDb = globalThis as unknown as { __neuralgtrDb?: DatabaseSync };

export function db(): DatabaseSync {
  globalDb.__neuralgtrDb ??= openDatabase(process.env.NEURALGTR_DB || `${process.cwd()}/.data/neuralgtr.db`);
  return globalDb.__neuralgtrDb;
}

/** Tests: start from an empty in-memory database. */
export function resetDatabaseForTests(): DatabaseSync {
  globalDb.__neuralgtrDb = openDatabase(":memory:");
  return globalDb.__neuralgtrDb;
}

/** Runs `fn` in a transaction (all of it or none). */
export function transaction<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    d.exec("COMMIT");
    return out;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}
