import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/providers/relay/route";
import { MEDIA_LIMITS } from "@/lib/media/media";

import { resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { createUser, signIn } from "../accounts/store";
import { resetKeyForTests } from "../sharing/crypto";
import { resetSyncKeysForTests } from "../sync/store";

import { providerChat, providerModels } from ".";
import { chatCompletions } from "../models";
import { requestConnections, withConnections } from "./context";
import { RELAY_HEADER, relayConnections } from "./relay";
import { saveConnection } from "./store";

const client = { ip: "127.0.0.1", userAgent: "NeuralGTR-Desktop/0.1.0" };
const PW = "correct horse battery";

type Seen = { url: string; headers: Record<string, string>; body: unknown };

/** Stands in for every host the server calls: answers by URL and records each request. */
function hosts(answer: (url: string) => Response): Seen[] {
  const seen: Seen[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      seen.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return answer(url);
    }),
  );
  return seen;
}

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  // Provider hosts are stubbed, so the SSRF guard's DNS lookup is skipped (CI has no network).
  process.env.NEURALGTR_LOCAL_PROVIDERS = "1";
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NEURALGTR_LOCAL_PROVIDERS;
  delete process.env.NEURALGTR_ACCOUNT_RELAY;
  delete process.env.NEURALGTR_ACCOUNT_RELAY_SECRET;
});

describe("/api/providers/relay (the account service)", () => {
  async function signedIn(email: string) {
    const user = await createUser({ email, password: PW }, client);
    const s = await signIn(email, PW, client);
    if (s.kind !== "session") throw new Error("expected a session");
    return { user, cookie: `ngtr_session=${s.token}` };
  }
  const relay = (cookie: string, body: unknown) =>
    POST(new Request("http://localhost/api/providers/relay", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));

  it("makes the request with the account's key, which never comes back", async () => {
    const { user, cookie } = await signedIn("a@example.com");
    const conn = await saveConnection(user.id, { kind: "openrouter", key: "sk-supersecret-9876" });
    const seen = hosts(() => Response.json({ choices: [{ message: { role: "assistant", content: "hi there" } }] }));
    const res = await relay(cookie, { op: "chat", id: conn.id, model: "gpt-x", body: { messages: [{ role: "user", content: "hi" }], stream: false } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("hi there");
    expect(text).not.toContain("supersecret");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: "https://openrouter.ai/api/v1/chat/completions", headers: { authorization: "Bearer sk-supersecret-9876" } });
  });

  it("refuses without a session, another account's connection, and malformed asks", async () => {
    const a = await signedIn("a@example.com");
    const b = await signedIn("b@example.com");
    const conn = await saveConnection(a.user.id, { kind: "openai", key: "sk-supersecret-9876" });
    const seen = hosts(() => Response.json({}));
    const chat = { op: "chat", id: conn.id, model: "gpt-x", body: { messages: [] } };
    expect((await relay("", chat)).status).toBe(401);
    expect((await relay(b.cookie, chat)).status).toBe(404);
    expect((await relay(a.cookie, { op: "chat", id: conn.id, model: "", body: { messages: [] } })).status).toBe(400);
    expect((await relay(a.cookie, { op: "image", id: conn.id, prompt: "x".repeat(MEDIA_LIMITS.prompt + 1), aspect: "1:1" })).status).toBe(400);
    expect((await relay(a.cookie, { op: "delete", id: conn.id })).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("lists the provider's own models for Test connection", async () => {
    const { user, cookie } = await signedIn("a@example.com");
    const conn = await saveConnection(user.id, { kind: "openai", key: "sk-supersecret-9876", models: "typed-model" });
    hosts(() => Response.json({ data: [{ id: "gpt-x" }] }));
    const res = await relay(cookie, { op: "models", id: conn.id, all: true });
    expect(((await res.json()) as { models: { id: string }[] }).models.map((m) => m.id)).toContain("gpt-x");
  });
});

describe("the desktop server's side of the relay", () => {
  const conn = { id: "work0001", kind: "openai", label: "Work", baseUrl: "", models: [], keyHint: "9876" };

  it("lists the account's connections without keys, and is off without the variables", async () => {
    const seen = hosts(() => Response.json({ connections: [conn, { kind: "nope" }, { ...conn, id: "BAD id" }] }));
    expect(await relayConnections()).toEqual([]);
    expect(seen).toEqual([]);
    process.env.NEURALGTR_ACCOUNT_RELAY = "http://127.0.0.1:5555";
    process.env.NEURALGTR_ACCOUNT_RELAY_SECRET = "s3cret";
    const conns = await requestConnections(new Request("http://x/api/chat"), null);
    expect(conns).toEqual([expect.objectContaining({ id: "work0001", kind: "openai", key: "", headers: {}, where: "relay" })]);
    expect(seen[0]).toMatchObject({ url: "http://127.0.0.1:5555/api/providers", headers: { [RELAY_HEADER]: "s3cret" } });
  });

  it("gives an empty list when the app's relay is down", async () => {
    process.env.NEURALGTR_ACCOUNT_RELAY = "http://127.0.0.1:5555";
    process.env.NEURALGTR_ACCOUNT_RELAY_SECRET = "s3cret";
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    expect([...(await relayConnections())]).toEqual([]);
  });

  it("says the account can't be reached, not that the provider is gone, when its list couldn't be read", async () => {
    process.env.NEURALGTR_ACCOUNT_RELAY = "http://127.0.0.1:5555";
    process.env.NEURALGTR_ACCOUNT_RELAY_SECRET = "s3cret";
    const ask = async (list: unknown) => {
      hosts(() => Response.json(list));
      const res = await withConnections(new Request("http://x/api/chat"), null, () => chatCompletions({ model: "ext:work0001:gpt-x", messages: [] }, new AbortController().signal));
      return [res.status, ((await res.json()) as { error: string }).error];
    };
    expect(await ask({ connections: [], unread: true })).toEqual([502, expect.stringContaining("can't be reached right now")]);
    expect(await ask({ connections: [] })).toEqual([404, expect.stringContaining("isn't connected any more")]);
  });

  it("sends chats and model lists through the relay, never to the provider", async () => {
    process.env.NEURALGTR_ACCOUNT_RELAY = "http://127.0.0.1:5555";
    process.env.NEURALGTR_ACCOUNT_RELAY_SECRET = "s3cret";
    const seen = hosts((url) => (url.endsWith("/relay") ? Response.json({ models: [{ id: "gpt-x" }] }) : Response.json({ connections: [conn] })));
    const [relayed] = await relayConnections();
    const signal = AbortSignal.timeout(5000);
    const body = { messages: [{ role: "user", content: "hi" }], stream: true };
    await providerChat(relayed, "gpt-x", body, signal);
    expect(seen.at(-1)).toMatchObject({ url: "http://127.0.0.1:5555/api/providers/relay", body: { op: "chat", id: "work0001", model: "gpt-x", body } });
    expect((await providerModels(relayed, signal)).map((m) => m.id)).toEqual(["gpt-x"]);
    expect(seen.at(-1)?.body).toEqual({ op: "models", id: "work0001", all: true });
    expect(seen.every((s) => s.url.startsWith("http://127.0.0.1:5555/"))).toBe(true);
  });
});
