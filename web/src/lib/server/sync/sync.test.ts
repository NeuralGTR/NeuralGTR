import { beforeEach, describe, expect, it } from "vitest";

import { all, get, run, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";

import { exportSync, pull, pullTexts, push, resetSyncKeysForTests, syncUsage } from "./store";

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

  it("pulls knowledge bases when asked, their texts only by id and only the owner's", async () => {
    const list = { kind: "knowledge" as const, id: "k1", stamp: 1, data: { id: "k1", name: "Contracts", sources: [] } };
    const text = (id: string, t: string) => ({ kind: "knowledge-text" as const, id, stamp: 1, data: { text: t } });
    await push(ana.id, [list, text("t1", "the lease"), text("t2", "the deed")]);
    expect((await pull(ana.id, 0)).items).toEqual([]);
    expect((await pull(ana.id, 0, ["knowledge"])).items).toEqual([list]);
    expect(await pullTexts(ana.id, ["t2", "t1", "gone"])).toEqual({ texts: [{ id: "t2", text: "the deed" }, { id: "t1", text: "the lease" }], left: [] });
    expect((await pullTexts(bo.id, ["t1"])).texts).toEqual([]);
    await push(ana.id, [{ kind: "knowledge-text", id: "t1", stamp: 2, deleted: true }]);
    expect((await pullTexts(ana.id, ["t1"])).texts).toEqual([]);
    expect((await exportSync(ana.id))["knowledge-text"]).toEqual([{ id: "t2", text: "the deed" }]);
  });

  it("sends big texts over several answers, always at least one, and refuses a bad list", async () => {
    const big = "x".repeat(5 * 1024 * 1024);
    for (const id of ["a", "b", "c"]) await push(ana.id, [{ kind: "knowledge-text", id, stamp: 1, data: { text: big } }]);
    const first = await pullTexts(ana.id, ["a", "b", "c"]);
    expect([first.texts.length, first.left.length].reduce((x, y) => x + y)).toBe(3);
    expect(first.left.length).toBeGreaterThan(0);
    expect((await pullTexts(ana.id, first.left)).texts.map((t) => t.id)).toEqual(first.left);
    for (const ids of [[], ["../x"], Array.from({ length: 51 }, (_, i) => `t${i}`)]) expect(await statusOf(() => pullTexts(ana.id, ids))).toBe(400);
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
