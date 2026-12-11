import { beforeEach, describe, expect, it } from "vitest";

import { PUT } from "@/app/api/code-sessions/route";
import { GET as syncGet, POST as syncPost } from "@/app/api/sync/route";
import type { SyncedCodeSession } from "@/lib/sync/code-session-copy";

import { resetDatabaseForTests } from "./accounts/db";
import { resetRateLimitsForTests } from "./accounts/http";
import { CLI_METHOD, createUser, EXTENSION_METHOD, signIn, startSession } from "./accounts/store";

const browser = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36" };
const NGTR_UA = "NeuralGTR-ngtr/0.2.0";
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
});

async function account(email: string) {
  const user = await createUser({ email, password: PW }, browser);
  const s = await signIn(email, PW, browser);
  if (s.kind !== "session") throw new Error("expected a session");
  return {
    cookie: { cookie: `ngtr_session=${s.token}` },
    ngtr: { authorization: `Bearer ${await startSession(user, { ...browser, userAgent: NGTR_UA }, CLI_METHOD)}`, "user-agent": NGTR_UA },
    extension: { authorization: `Bearer ${await startSession(user, browser, EXTENSION_METHOD)}` },
  };
}

const terminal = { id: "ngtr-computer-1", name: "studio", platform: "darwin" };
const session = (id: string, text = "Fix the failing test"): SyncedCodeSession => ({
  id,
  computer: terminal,
  project: "slugify",
  title: "Fix the test",
  createdAt: 1,
  updatedAt: 2,
  entries: [
    { kind: "user", text, at: 1 },
    { kind: "tools", count: 3, failed: 0, at: 2 },
    { kind: "assistant", text: "Fixed.", at: 2 },
  ],
  earlier: 0,
});

const put = (headers: Record<string, string>, body: unknown) =>
  PUT(new Request("http://localhost/api/code-sessions", { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

/** What a browser of the account pulls, as the web app asks for it. */
async function pulled(cookie: Record<string, string>) {
  const res = await syncGet(new Request("http://localhost/api/sync?since=0&code=1", { headers: cookie }));
  const items = ((await res.json()) as { items: { kind: string; id: string; deleted?: boolean; data?: SyncedCodeSession }[] }).items;
  return items.filter((i) => i.kind === "code-session" && !i.deleted).map((i) => i.data!);
}

describe("ngtr's Code sessions in the account", () => {
  it("ngtr's sessions reach the account's browsers; it deletes the ones it names, and each run leaves the others'", async () => {
    const me = await account("a@example.com");
    expect((await put(me.ngtr, { computer: terminal, sessions: [session("s1"), session("s2")] })).status).toBe(200);
    expect((await pulled(me.cookie)).map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    // Another ngtr run on the same computer sends only its own session: the first run's stay.
    await put(me.ngtr, { computer: terminal, sessions: [session("s3")] });
    expect((await pulled(me.cookie)).map((s) => s.id).sort()).toEqual(["s1", "s2", "s3"]);
    expect(await (await put(me.ngtr, { computer: terminal, sessions: [session("s2", "Now the docs")], gone: ["s1"] })).json()).toEqual({ saved: 1, deleted: 1 });
    const left = await pulled(me.cookie);
    expect(left.map((s) => s.id).sort()).toEqual(["s2", "s3"]);
    expect(left.find((s) => s.id === "s2")!.entries[0]).toEqual({ kind: "user", text: "Now the docs", at: 1 });
  });

  it("keeps the computer's 30 newest", async () => {
    const me = await account("a@example.com");
    const at = (id: string, t: number) => ({ ...session(id), updatedAt: t });
    await put(me.ngtr, { computer: terminal, sessions: Array.from({ length: 30 }, (_, i) => at(`s${i}`, 100 + i)) });
    await put(me.ngtr, { computer: terminal, sessions: [at("new", 1000)] });
    const ids = (await pulled(me.cookie)).map((s) => s.id);
    expect(ids).toHaveLength(30);
    expect(ids).toContain("new");
    expect(ids).not.toContain("s0");
  });

  it("never touches a session another computer wrote", async () => {
    const me = await account("a@example.com");
    const desktop = { id: "desktop-computer-1", name: "laptop", platform: "darwin" };
    const theirs = { ...session("d1"), computer: desktop };
    const res = await syncPost(new Request("http://localhost/api/sync", { method: "POST", headers: { "content-type": "application/json", ...me.cookie }, body: JSON.stringify({ changes: [{ kind: "code-session", id: "d1", stamp: 1, data: theirs }] }) }));
    expect(res.status).toBe(200);
    // Overwriting it, and naming it as deleted, both leave it as it was.
    expect(await (await put(me.ngtr, { computer: terminal, sessions: [session("d1", "taken over")], gone: ["d1"] })).json()).toEqual({ saved: 0, deleted: 0 });
    expect(await pulled(me.cookie)).toEqual([theirs]);
  });

  it("is written under the computer the request names, held to the synced limits", async () => {
    const me = await account("a@example.com");
    const big = { ...session("s1", "x".repeat(10_000)), computer: { id: "someone-else-1", name: "other", platform: "linux" }, tools: "secret output" };
    await put(me.ngtr, { computer: terminal, sessions: [big] });
    const [s] = await pulled(me.cookie);
    expect(s.computer).toEqual(terminal);
    expect(s.entries[0].kind === "user" && s.entries[0].text.length).toBe(2_001);
    expect(s).not.toHaveProperty("tools");
  });

  it("only ngtr's own session writes here", async () => {
    const me = await account("a@example.com");
    const body = { computer: terminal, sessions: [session("s1")] };
    expect((await put(me.extension, body)).status).toBe(403);
    expect((await put(me.cookie, body)).status).toBe(403);
    expect((await put({}, body)).status).toBe(401);
    expect(await pulled(me.cookie)).toEqual([]);
  });

  it("refuses what isn't a computer and its sessions", async () => {
    const me = await account("a@example.com");
    expect((await put(me.ngtr, { computer: { id: "x", name: "a" }, sessions: [] })).status).toBe(400);
    expect((await put(me.ngtr, { computer: terminal, sessions: "s1" })).status).toBe(400);
    expect((await put(me.ngtr, { computer: terminal, sessions: [], gone: "s1" })).status).toBe(400);
    expect((await put(me.ngtr, { computer: terminal, sessions: Array.from({ length: 31 }, (_, i) => session(`s${i}`)) })).status).toBe(400);
  });
});
