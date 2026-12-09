import { beforeEach, describe, expect, it } from "vitest";

import { all, get, run, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";

import { exportSync, pull, push, resetSyncKeysForTests, syncUsage } from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
let ana: UserRow;
let bo: UserRow;

const chat = (id: string, text: string, stamp: number) => ({ kind: "conversation" as const, id, stamp, data: { id, title: text, messages: [] } });

async function statusOf(fn: () => unknown): Promise<number> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AccountError) return e.status;
    throw e;
  }
  return 200;
}

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: PW }, client);
  bo = await createUser({ email: "bo@x.io", name: "Bo", password: PW }, client);
});

describe("account sync store", () => {
  it("stores items encrypted, per user, and pulls them back", async () => {
    await push(ana.id, [chat("c1", "my secret plans", 10)]);
    const raw = JSON.stringify(await all("SELECT * FROM sync_items")) + JSON.stringify(await all("SELECT data_key FROM users"));
    expect(raw).not.toContain("secret plans");
    expect((await pull(ana.id, 0)).items).toEqual([chat("c1", "my secret plans", 10)]);
    // Someone else sees nothing.
    expect((await pull(bo.id, 0)).items).toEqual([]);
    // A row moved to another user doesn't decrypt (each row is bound to its user, kind and id).
    await run("UPDATE sync_items SET user_id = ?", bo.id);
    await expect(pull(bo.id, 0)).rejects.toThrow();
  });

  it("returns only what changed since a revision", async () => {
    const r1 = (await push(ana.id, [chat("c1", "a", 1), chat("c2", "b", 1)])).rev;
    await push(ana.id, [chat("c2", "b2", 2)]);
    const since = await pull(ana.id, r1);
    expect(since.items.map((i) => i.id)).toEqual(["c2"]);
    expect((await pull(ana.id, since.rev)).items).toEqual([]);
  });

  it("pulls Code sessions and preferences only for clients that ask for them", async () => {
    const session = { kind: "code-session" as const, id: "s1", stamp: 3, data: { id: "s1", title: "Fix the build" } };
    const prefs = { kind: "preferences" as const, id: "preferences", stamp: 4, data: { theme: "dark" } };
    await push(ana.id, [chat("c1", "a", 1), session, prefs]);
    // An app from before them would read one as some other kind (or delete it as one it doesn't know).
    expect((await pull(ana.id, 0)).items.map((i) => i.kind)).toEqual(["conversation"]);
    expect((await pull(ana.id, 0, ["code-session"])).items).toEqual([chat("c1", "a", 1), session]);
    expect((await pull(ana.id, 0, ["code-session", "preferences"])).items).toEqual([chat("c1", "a", 1), session, prefs]);
    // Either way the revision moves past them, so nothing is asked for again.
    expect((await pull(ana.id, 0)).rev).toBe((await pull(ana.id, 0, ["code-session", "preferences"])).rev);
  });

  it("keeps the newest edit and returns the server's version for an older one", async () => {
    await push(ana.id, [chat("c1", "new", 20)]);
    const res = await push(ana.id, [chat("c1", "old", 10)]);
    expect(res.rejected).toEqual([chat("c1", "new", 20)]);
    expect((await pull(ana.id, 0)).items[0]).toEqual(chat("c1", "new", 20));
  });

  it("keeps deletions so other devices delete too", async () => {
    await push(ana.id, [chat("c1", "a", 1)]);
    const r = (await push(ana.id, [{ kind: "conversation", id: "c1", stamp: 2, deleted: true }])).rev;
    expect((await pull(ana.id, r - 1)).items).toEqual([{ kind: "conversation", id: "c1", stamp: 2, deleted: true }]);
    expect((await syncUsage(ana.id)).items).toBe(0);
    expect((await exportSync(ana.id)).conversation).toEqual([]);
  });

  it("validates input", async () => {
    expect(await statusOf(() => push(ana.id, "nope"))).toBe(400);
    expect(await statusOf(() => push(ana.id, [{ kind: "users", id: "x", stamp: 1, data: {} }]))).toBe(400);
    expect(await statusOf(() => push(ana.id, [{ kind: "memory", id: "../x", stamp: 1, data: {} }]))).toBe(400);
    expect(await statusOf(() => push(ana.id, [{ kind: "memory", id: "m1", stamp: 1, data: "text" }]))).toBe(400);
    expect(await statusOf(() => push(ana.id, [{ kind: "memory", id: "m1", stamp: -1, data: {} }]))).toBe(400);
  });

  it("exports decrypted data and deletes it with the account", async () => {
    await push(ana.id, [chat("c1", "a", 1), { kind: "memory", id: "m1", stamp: 1, data: { id: "m1", text: "likes tea" } }]);
    expect((await exportSync(ana.id)).memory).toEqual([{ id: "m1", text: "likes tea" }]);
    await run("DELETE FROM users WHERE id = ?", ana.id);
    expect(await get("SELECT COUNT(*) AS n FROM sync_items")).toEqual({ n: 0 });
  });
});
