import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as viewLink } from "@/app/api/share/[token]/route";
import { DELETE as deleteShare, PATCH as patchShare } from "@/app/api/shared-sessions/[id]/route";
import { GET as listShares, POST as postShare } from "@/app/api/shared-sessions/route";
import { POST as postReport } from "@/app/api/reports/route";
import type { AgentItem } from "@/lib/agent/loop";
import { SESSION_SHARE_LIMITS, SHARE_FORMAT, shareSession, type SharedSessionContent } from "@/lib/agent/session-share";
import type { LinkView, SharedCodeSession } from "@/lib/sharing/types";

import { all, get, resetDatabaseForTests, run } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { CLI_METHOD, createUser, EXTENSION_METHOD, signIn, startSession, type UserRow } from "../accounts/store";

import { resetKeyForTests } from "./crypto";
import { listReports, resolveReport } from "./store";

const browser = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh) Chrome/130.0 Safari/537.36" };
const NGTR_UA = "NeuralGTR-ngtr/0.2.0";
const PW = "correct horse battery";
const ROOT = "/Users/ana/dev/shop";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
});
afterEach(() => vi.unstubAllEnvs());

async function account(email: string) {
  const user = await createUser({ email, password: PW }, browser);
  const s = await signIn(email, PW, browser);
  if (s.kind !== "session") throw new Error("expected a session");
  return {
    user,
    cookie: { cookie: `ngtr_session=${s.token}` },
    ngtr: { authorization: `Bearer ${await startSession(user, { ...browser, userAgent: NGTR_UA }, CLI_METHOD)}`, "user-agent": NGTR_UA },
    extension: { authorization: `Bearer ${await startSession(user, browser, EXTENSION_METHOD)}` },
  };
}

const items: AgentItem[] = [
  { kind: "user", id: "u1", text: `Fix the login in ${ROOT}/src/login.ts, token=hunter2hunter2`, at: 1 },
  { kind: "assistant", id: "a1", text: "Fixed it.", at: 2, calls: [{ id: "t1", name: "edit_file", arguments: "{}" }] },
  { kind: "tool", id: "x1", callId: "t1", name: "edit_file", args: { path: "src/login.ts" }, status: "done", output: "Edited.", edit: { path: "src/login.ts", before: "a\n", after: "b\n" } },
];
const content = (title = "Fix login"): SharedSessionContent =>
  shareSession({ id: "session-login", projectId: "p1", title, createdAt: 1, updatedAt: 2, items, todos: [], mode: "ask" }, { roots: [ROOT], diffs: false });

const send = (method: string, url: string, headers: Record<string, string>, body?: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const share = async (headers: Record<string, string>, body: unknown = { source: "session-login", session: content() }) => postShare(send("POST", "/api/shared-sessions", headers, body));
const ok = async (res: Response) => {
  expect(res.status).toBeLessThan(300);
  return (await res.json()) as SharedCodeSession;
};
const params = <P,>(p: P) => ({ params: Promise.resolve(p) });
const view = (token: string, ip = "203.0.113.9") => viewLink(new Request(`http://localhost/api/share/${token}`, { headers: { "x-forwarded-for": ip } }), params({ token }));

describe("sharing a Code session as a link", () => {
  it("anyone with the link reads the stripped session; the database keeps it encrypted", async () => {
    const me = await account("a@example.com");
    const s = await ok(await share(me.cookie));
    expect(s.link).toBeTruthy();
    const res = await view(s.link!);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const v = (await res.json()) as LinkView;
    expect(v.kind).toBe("code");
    if (v.kind !== "code") return;
    expect(v.session.title).toBe("Fix login");
    expect(v.session.changes).toEqual({ x1: [{ path: "src/login.ts", added: 1, removed: 1 }] });
    expect(JSON.stringify(v)).not.toContain("/Users/ana");
    expect(JSON.stringify(v)).not.toContain("hunter2hunter2");
    const row = await get<Record<string, string>>("SELECT * FROM shared_code_sessions WHERE id = ?", s.id);
    expect(JSON.stringify(row)).not.toContain("Fix login");
    expect(JSON.stringify(row)).not.toContain(s.link!);
    expect(row?.source).not.toContain("session-login");
  });

  it("sharing the same session again updates what its link shows, and keeps the link", async () => {
    const me = await account("a@example.com");
    const first = await ok(await share(me.cookie));
    const again = await ok(await share(me.cookie, { source: "session-login", session: content("Fix login, take two") }));
    expect(again.id).toBe(first.id);
    expect(again.link).toBe(first.link);
    const v = (await (await view(first.link!)).json()) as LinkView;
    expect(v.kind === "code" && v.session.title).toBe("Fix login, take two");
    const found = (await (await listShares(send("GET", "/api/shared-sessions?source=session-login", me.cookie))).json()) as { items: SharedCodeSession[] };
    expect(found.items.map((x) => x.id)).toEqual([first.id]);
  });

  it("New link replaces the token, and deleting it ends the link", async () => {
    const me = await account("a@example.com");
    const s = await ok(await share(me.cookie));
    const next = await ok(await patchShare(send("PATCH", `/api/shared-sessions/${s.id}`, me.cookie, { link: true }), params({ id: s.id })));
    expect(next.link).not.toBe(s.link);
    expect((await view(s.link!)).status).toBe(404);
    expect((await view(next.link!)).status).toBe(200);
    expect((await deleteShare(send("DELETE", `/api/shared-sessions/${s.id}`, me.cookie), params({ id: s.id }))).status).toBe(200);
    expect((await view(next.link!)).status).toBe(404);
    expect(await all("SELECT id FROM shared_code_sessions")).toEqual([]);
  });

  it("ngtr shares with its own sign-in; the extension's token, no session and another site's page can't", async () => {
    const me = await account("a@example.com");
    expect((await share(me.ngtr)).status).toBe(201);
    expect((await share(me.extension)).status).toBe(403);
    expect((await share({})).status).toBe(401);
    expect((await share({ ...me.cookie, origin: "https://evil.example" })).status).toBe(403);
  });

  it("another account can't see, replace or delete your link, and gets the same answer as for none", async () => {
    const me = await account("a@example.com");
    const other = await account("b@example.com");
    const s = await ok(await share(me.cookie));
    expect((await patchShare(send("PATCH", `/api/shared-sessions/${s.id}`, other.cookie, { link: true }), params({ id: s.id }))).status).toBe(404);
    expect((await deleteShare(send("DELETE", `/api/shared-sessions/${s.id}`, other.cookie), params({ id: s.id }))).status).toBe(404);
    expect((await deleteShare(send("DELETE", "/api/shared-sessions/cs_nope", other.cookie), params({ id: "cs_nope" }))).status).toBe(404);
    const theirs = (await (await listShares(send("GET", "/api/shared-sessions?source=session-login", other.cookie))).json()) as { items: SharedCodeSession[] };
    expect(theirs.items).toEqual([]);
    // The same session id from another account is another share.
    expect((await ok(await share(other.cookie))).id).not.toBe(s.id);
    expect((await view(s.link!)).status).toBe(200);
  });

  it.each([
    ["a forged token", "x".repeat(43)],
    ["a token too short", "abc"],
    ["a token too long", "x".repeat(200)],
  ])("refuses %s", async (_, token) => {
    expect((await view(token)).status).toBe(404);
  });

  it("refuses a body that isn't a shared session, or is too large, and a session id it can't use", async () => {
    const me = await account("a@example.com");
    expect((await share(me.cookie, { source: "session-login", session: { format: "nope", items: [] } })).status).toBe(400);
    expect((await share(me.cookie, { source: "session-login", session: { format: SHARE_FORMAT, items: [{ kind: "user", id: "u", text: "x".repeat(SESSION_SHARE_LIMITS.bytes), at: 1 }] } })).status).toBe(413);
    expect((await share(me.cookie, { source: "../../etc", session: content() })).status).toBe(400);
    expect((await share(me.cookie, { session: content() })).status).toBe(400);
  });

  it("stops reading a body far over the cap, with or without its length", async () => {
    const me = await account("a@example.com");
    const big = "x".repeat(SESSION_SHARE_LIMITS.bytes + 100 * 1024);
    const streamed = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    const req = new Request("http://localhost/api/shared-sessions", { method: "POST", headers: { "content-type": "application/json", ...me.cookie }, body: streamed, duplex: "half" } as RequestInit);
    expect((await postShare(req)).status).toBe(413);
    expect((await share(me.cookie, { source: "session-login", session: big })).status).toBe(413);
  });

  it("waits for a confirmed email where the server sends mail", async () => {
    const me = await account("a@example.com");
    vi.stubEnv("NEURALGTR_RESEND_API_KEY", "re_test");
    vi.stubEnv("NEURALGTR_MAIL_FROM", "NeuralGTR <noreply@example.com>");
    expect((await share(me.cookie)).status).toBe(403);
    await run("UPDATE users SET email_verified_at = 1 WHERE id = ?", me.user.id);
    expect((await share(me.cookie)).status).toBe(201);
  });

  it("limits how many links one network may open a minute", async () => {
    const me = await account("a@example.com");
    const s = await ok(await share(me.cookie));
    let last = 200;
    for (let i = 0; i < 121; i++) last = (await view(s.link!, "198.51.100.7")).status;
    expect(last).toBe(429);
    // Counted per network: another one still reads it.
    expect((await view(s.link!, "198.51.100.8")).status).toBe(200);
  });

  it("caps the links one account keeps", async () => {
    const me = await account("a@example.com");
    for (let i = 0; i < SESSION_SHARE_LIMITS.perOwner; i++)
      await run(
        "INSERT INTO shared_code_sessions (id, owner_id, source, title, data, created_at, updated_at) VALUES (?, ?, ?, '', '', 0, 0)",
        `cs_${i}`,
        me.user.id,
        `src${i}`,
      );
    expect((await share(me.cookie)).status).toBe(409);
  });
});

describe("reporting a shared Code session", () => {
  it("anyone with the link reports it; an admin removes it and the link stops working", async () => {
    const me = await account("a@example.com");
    const s = await ok(await share(me.cookie));
    const res = await postReport(send("POST", "/api/reports", {}, { token: s.link, reason: "spam", details: "ads" }));
    expect(res.status).toBeLessThan(300);
    const [r] = await listReports();
    expect(r).toMatchObject({ kind: "code", chatTitle: "Fix login", chatStatus: "active", messageId: null });
    expect(r.snapshot.map((x) => x.content)).toContain("Fixed it.");
    const admin = await createUser({ email: "admin@example.com", password: PW }, browser);
    await expect(resolveReport(r.id, admin as UserRow, "remove_message", "", browser)).rejects.toThrow();
    await resolveReport(r.id, admin as UserRow, "remove_chat", "spam", browser);
    expect((await view(s.link!)).status).toBe(404);
    const mine = (await (await listShares(send("GET", "/api/shared-sessions", me.cookie))).json()) as { items: SharedCodeSession[] };
    expect(mine.items[0]).toMatchObject({ status: "removed", removedReason: "spam", link: null });
    // Sharing it again says why instead of making a new link.
    expect((await share(me.cookie)).status).toBe(410);
  });
});
