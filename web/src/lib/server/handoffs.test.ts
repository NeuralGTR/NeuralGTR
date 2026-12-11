import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/handoffs/route";
import { HANDOFF_BYTES_MAX, HANDOFF_TTL_MS } from "@/lib/agent/handoff";

import { resetDatabaseForTests } from "./accounts/db";
import { resetRateLimitsForTests } from "./accounts/http";
import { CLI_METHOD, createUser, EXTENSION_METHOD, signIn, startSession } from "./accounts/store";
import { MAX_PER_USER } from "./handoffs";

const browser = { ip: "127.0.0.1", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0 Safari/537.36" };
const NGTR_UA = "NeuralGTR-ngtr/0.2.0";
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
});
afterEach(() => vi.useRealTimers());

/** One account with a browser session and its ngtr's and extension's bearer sessions, as sign-in makes them. */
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

const chat = { title: "Dark mode", text: "Add a dark mode to the site.\n\nContext from the chat...", attachments: [{ id: "a1", name: "notes.md", size: 5, kind: "text", text: "notes", truncated: false }] };

const leave = (headers: Record<string, string>, body: unknown = chat) => {
  const json = JSON.stringify(body);
  return POST(new Request("http://localhost/api/handoffs", { method: "POST", headers: { "content-type": "application/json", "content-length": String(json.length), ...headers }, body: json }));
};
const take = (headers: Record<string, string>, code: string) => GET(new Request(`http://localhost/api/handoffs?code=${encodeURIComponent(code)}`, { headers }));
const codeOf = async (res: Response) => {
  expect(res.status).toBe(200);
  return ((await res.json()) as { code: string }).code;
};

describe("chats handed to ngtr", () => {
  it("a browser leaves a chat and the account's ngtr takes it, once", async () => {
    const me = await account("a@example.com");
    const code = await codeOf(await leave(me.cookie));
    expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    const res = await take(me.ngtr, code.toLowerCase().replace("-", ""));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(chat);
    expect((await take(me.ngtr, code)).status).toBe(404);
  });

  it("the extension leaves one with its bearer session", async () => {
    const me = await account("a@example.com");
    expect((await take(me.ngtr, await codeOf(await leave(me.extension)))).status).toBe(200);
  });

  it("only ngtr takes one, only its own account's, and the code stays for its owner", async () => {
    const me = await account("a@example.com");
    const other = await account("b@example.com");
    const code = await codeOf(await leave(me.cookie));
    expect((await take(me.cookie, code)).status).toBe(403);
    expect((await take(me.extension, code)).status).toBe(403);
    expect((await take(other.ngtr, code)).status).toBe(404);
    expect((await take(me.ngtr, code)).status).toBe(200);
  });

  it("ngtr's token can't leave one, and a request with no session can't either", async () => {
    const me = await account("a@example.com");
    expect((await leave(me.ngtr)).status).toBe(403);
    expect((await leave({})).status).toBe(401);
  });

  it("another site's page can't leave one with the browser's cookie", async () => {
    const me = await account("a@example.com");
    expect((await leave({ ...me.cookie, origin: "https://evil.example" })).status).toBe(403);
  });

  it("refuses what isn't a chat, and a body over the limit before reading it", async () => {
    const me = await account("a@example.com");
    expect((await leave(me.cookie, { ...chat, text: "" })).status).toBe(400);
    expect((await leave(me.cookie, { ...chat, attachments: [{ ...chat.attachments[0], kind: "video" }] })).status).toBe(400);
    expect((await leave(me.cookie, { ...chat, attachments: [{ ...chat.attachments[0], dataUrl: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await leave({ ...me.cookie }, { ...chat, attachments: [{ ...chat.attachments[0], text: "x".repeat(HANDOFF_BYTES_MAX + 70_000) }] })).status).toBe(413);
  });

  it("a code expires after ten minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const me = await account("a@example.com");
    const code = await codeOf(await leave(me.cookie));
    vi.setSystemTime(Date.now() + HANDOFF_TTL_MS + 1);
    expect((await take(me.ngtr, code)).status).toBe(404);
  });

  it("an account keeps its newest few: a new one past the limit drops the oldest", async () => {
    const me = await account("a@example.com");
    const codes: string[] = [];
    for (let i = 0; i <= MAX_PER_USER; i++) codes.push(await codeOf(await leave(me.cookie)));
    expect((await take(me.ngtr, codes[0])).status).toBe(404);
    expect((await take(me.ngtr, codes.at(-1)!)).status).toBe(200);
  });
});
