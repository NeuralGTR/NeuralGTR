// Tests never call outside services: the breached-password check (lib/server/accounts/breach.ts) is
// off unless a test turns it on with its own fake fetch.
process.env.NEURALGTR_BREACH_CHECK = "off";
