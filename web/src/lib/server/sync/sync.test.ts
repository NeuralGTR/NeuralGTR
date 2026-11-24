import { beforeEach, describe, expect, it } from "vitest";

import { db, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";

import { exportSync, pull, push, resetSyncKeysForTests, syncUsage } from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
let ana: UserRow;
let bo: UserRow;

const chat = (id: string, text: string, stamp: number) => ({ kind: "conversation" as const, id, stamp, data: { id, title: text, messages: [] } });

function statusOf(fn: () => unknown): number {
  try {
    fn();
  } catch (e) {
    if (e instanceof AccountError) return e.status;
    throw e;
  }
  return 200;
}

beforeEach(async () => {
  resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: PW }, client);
  bo = await createUser({ email: "bo@x.io", name: "Bo", password: PW }, client);
});

describe("account sync store", () => {
  it("stores items encrypted, per user, and pulls them back", () => {
    push(ana.id, [chat("c1", "my secret plans", 10)]);
    const raw = JSON.stringify(db().prepare("SELECT * FROM sync_items").all()) + JSON.stringify(db().prepare("SELECT data_key FROM users").all());
    expect(raw).not.toContain("secret plans");
    expect(pull(ana.id, 0).items).toEqual([chat("c1", "my secret plans", 10)]);
    // Someone else sees nothing.
    expect(pull(bo.id, 0).items).toEqual([]);
    // A row moved to another user doesn't decrypt (each row is bound to its user, kind and id).
    db().prepare("UPDATE sync_items SET user_id = ?").run(bo.id);
    expect(() => pull(bo.id, 0)).toThrow();
  });

  it("returns only what changed since a revision", () => {
    const r1 = push(ana.id, [chat("c1", "a", 1), chat("c2", "b", 1)]).rev;
    push(ana.id, [chat("c2", "b2", 2)]);
    const since = pull(ana.id, r1);
    expect(since.items.map((i) => i.id)).toEqual(["c2"]);
    expect(pull(ana.id, since.rev).items).toEqual([]);
  });

  it("keeps the newest edit and returns the server's version for an older one", () => {
    push(ana.id, [chat("c1", "new", 20)]);
    const res = push(ana.id, [chat("c1", "old", 10)]);
    expect(res.rejected).toEqual([chat("c1", "new", 20)]);
    expect(pull(ana.id, 0).items[0]).toEqual(chat("c1", "new", 20));
  });

  it("keeps deletions so other devices delete too", () => {
    push(ana.id, [chat("c1", "a", 1)]);
    const r = push(ana.id, [{ kind: "conversation", id: "c1", stamp: 2, deleted: true }]).rev;
    expect(pull(ana.id, r - 1).items).toEqual([{ kind: "conversation", id: "c1", stamp: 2, deleted: true }]);
    expect(syncUsage(ana.id).items).toBe(0);
    expect(exportSync(ana.id).conversation).toEqual([]);
  });

  it("validates input", () => {
    expect(statusOf(() => push(ana.id, "nope"))).toBe(400);
    expect(statusOf(() => push(ana.id, [{ kind: "users", id: "x", stamp: 1, data: {} }]))).toBe(400);
    expect(statusOf(() => push(ana.id, [{ kind: "memory", id: "../x", stamp: 1, data: {} }]))).toBe(400);
    expect(statusOf(() => push(ana.id, [{ kind: "memory", id: "m1", stamp: 1, data: "text" }]))).toBe(400);
    expect(statusOf(() => push(ana.id, [{ kind: "memory", id: "m1", stamp: -1, data: {} }]))).toBe(400);
  });

  it("exports decrypted data and deletes it with the account", () => {
    push(ana.id, [chat("c1", "a", 1), { kind: "memory", id: "m1", stamp: 1, data: { id: "m1", text: "likes tea" } }]);
    expect(exportSync(ana.id).memory).toEqual([{ id: "m1", text: "likes tea" }]);
    db().prepare("DELETE FROM users WHERE id = ?").run(ana.id);
    expect(db().prepare("SELECT COUNT(*) AS n FROM sync_items").get()).toEqual({ n: 0 });
  });
});
