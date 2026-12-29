// Tests never call outside services: the breached-password check (lib/server/accounts/breach.ts) is
// off unless a test turns it on with its own fake fetch.
process.env.NEURALGTR_BREACH_CHECK = "off";
// Nor somebody's data: the database is in memory unless a test names a temporary folder (lib/server/accounts/db.ts refuses the rest).
process.env.NEURALGTR_DB = "memory://";
delete process.env.NEURALGTR_DATABASE_URL;
delete process.env.DATABASE_URL;
