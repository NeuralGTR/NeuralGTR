import { beforeEach, describe, expect, it } from "vitest";

import { all, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";
import { resetSyncKeysForTests } from "../sync/store";

import { accountSearchBackend, deleteAccountSearch, getAccountSearch, saveAccountSearch } from "./search-store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
let ana: UserRow;
let bo: UserRow;

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: "correct horse battery" }, client);
  bo = await createUser({ email: "bo@x.io", name: "Bo", password: "correct horse battery" }, client);
});

describe("the search engine kept in an account", () => {
  it("keeps the key encrypted, lists only a hint, and gives it back only for a search", async () => {
    const view = await saveAccountSearch(ana.id, { kind: "tavily", key: "tvly-secret-key-1234" });
    expect(view).toMatchObject({ kind: "tavily", hint: "1234" });
    expect(JSON.stringify(await all("SELECT * FROM search_backends"))).not.toContain("tvly-secret");
    expect(JSON.stringify(await getAccountSearch(ana.id))).not.toContain("tvly-secret");
    expect(await accountSearchBackend(ana.id)).toEqual({ kind: "tavily", key: "tvly-secret-key-1234" });
    // Per account: another one has none.
    expect(await accountSearchBackend(bo.id)).toBeNull();
  });

  it("keeps a SearXNG address the same way, with its host as the hint", async () => {
    expect((await saveAccountSearch(ana.id, { kind: "searxng", url: "searx.example.org/search" })).hint).toBe("searx.example.org");
    expect(await accountSearchBackend(ana.id)).toEqual({ kind: "searxng", url: "https://searx.example.org" });
  });

  it("refuses what isn't an engine, and forgets it on removal", async () => {
    await expect(saveAccountSearch(ana.id, { kind: "tavily", key: "" })).rejects.toBeInstanceOf(AccountError);
    await expect(saveAccountSearch(ana.id, { kind: "bing", key: "k" })).rejects.toBeInstanceOf(AccountError);
    await saveAccountSearch(ana.id, { kind: "exa", key: "exa-key-abcd" });
    await deleteAccountSearch(ana.id);
    expect(await getAccountSearch(ana.id)).toBeNull();
    expect(await accountSearchBackend(ana.id)).toBeNull();
  });
});
