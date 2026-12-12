import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { externalModelId } from "@/lib/models/providers";

import { resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";
import { chatCompletions, listModels } from "../models";
import { withConnections } from "../providers/context";
import { saveConnection } from "../providers/store";
import { resetSyncKeysForTests } from "../sync/store";

import { resetKeyForTests } from "./crypto";
import {
  createModelShare,
  deleteModelShare,
  joinedShares,
  joinModelShare,
  memberConnections,
  ownedShares,
  previewInvite,
  removeShareMember,
  requireSharedModels,
  updateModelShare,
} from "./model-shares";

// docs/product/sharing.md#shared-models: an account shares a connection by link; members chat with its models through
// the real chat path, within the daily limit, and never get the key.
const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
const KEY = "sk-owner-secret-4242";

let owner: UserRow;
let ana: UserRow;
let bo: UserRow;
let sent: { url: string; auth: string | null; body: Record<string, unknown> }[];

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
  vi.stubEnv("NEURALGTR_SHARED_MODELS", "1");
  vi.stubEnv("NEURALGTR_LOCAL_PROVIDERS", "1");
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  owner = await createUser({ email: "owner@x.io", name: "Dana", password: PW }, client);
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: PW }, client);
  bo = await createUser({ email: "bo@x.io", password: PW }, client);
  sent = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("http://127.0.0.1:5000/")) return new Response("{}", { status: 404 });
    sent.push({
      url,
      auth: new Headers(init?.headers).get("authorization"),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    return Response.json({
      choices: [{ message: { role: "assistant", content: "hi" } }],
    });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function shared(perDay = 2) {
  const conn = await saveConnection(owner.id, {
    kind: "custom",
    label: "Home server",
    baseUrl: "http://127.0.0.1:5000/v1",
    key: KEY,
    models: ["qwen", "llama"],
  });
  const share = await createModelShare(
    owner,
    {
      connection: conn.id,
      name: "Family models",
      models: ["qwen"],
      perDay,
      maxMembers: 1,
    },
    client,
  );
  return { conn, share, token: share.token! };
}

/** One chat request as a signed-in member's browser sends it. */
const chat = (user: UserRow, model: string, extra: Record<string, unknown> = {}) =>
  withConnections(new Request("http://localhost/api/chat"), user, () =>
    chatCompletions({ model, messages: [{ role: "user", content: "hello" }], ...extra }, AbortSignal.timeout(5000)),
  );

describe("shared models", () => {
  it("shows the invite, joins, and lists the models without the key or address", async () => {
    const { share, token } = await shared();
    const invite = await previewInvite(ana, token);
    expect(invite).toMatchObject({
      name: "Family models",
      owner: "Dana",
      provider: null,
      models: ["qwen"],
      perDay: 2,
      joined: false,
    });
    await joinModelShare(ana, token, client);
    expect(await joinedShares(ana.id)).toEqual([
      {
        id: share.id,
        name: "Family models",
        owner: "Dana",
        models: ["qwen"],
        perDay: 2,
        usedToday: 0,
      },
    ]);
    const { models } = await withConnections(new Request("http://localhost/api/models"), ana, () => listModels());
    const listed = models.find((m) => m.id === externalModelId(share.id, "qwen"));
    expect(listed?.provider?.label).toBe("Family models (shared by Dana)");
    expect(JSON.stringify(models)).not.toContain(KEY);
  });

  it("sends a member's chat with the owner's key, counts it, and refuses past the day's limit", async () => {
    const { share, token } = await shared(2);
    await joinModelShare(ana, token, client);
    const id = externalModelId(share.id, "qwen");
    expect((await chat(ana, id, { provider_options: { model: "llama" } })).status).toBe(200);
    expect(sent[0]).toMatchObject({
      url: "http://127.0.0.1:5000/v1/chat/completions",
      auth: `Bearer ${KEY}`,
      body: { model: "qwen" },
    });
    expect((await chat(ana, id)).status).toBe(200);
    const refused = await chat(ana, id);
    expect(refused.status).toBe(429);
    expect(sent).toHaveLength(2);
    expect((await ownedShares(owner.id))[0].members[0]).toMatchObject({
      name: "Ana",
      usedToday: 2,
    });
  });

  it("only offers the models the owner picked", async () => {
    const { share, token } = await shared();
    await joinModelShare(ana, token, client);
    expect((await chat(ana, externalModelId(share.id, "llama"))).status).toBe(404);
    expect(sent).toEqual([]);
  });

  it("gives nothing to someone who isn't in it, or no longer is", async () => {
    const { share, token } = await shared();
    expect(await memberConnections(bo.id)).toEqual([]);
    expect((await chat(bo, externalModelId(share.id, "qwen"))).status).toBe(404);
    await joinModelShare(ana, token, client);
    await removeShareMember(owner, share.id, ana.id, client);
    expect((await chat(ana, externalModelId(share.id, "qwen"))).status).toBe(404);
    expect(sent).toEqual([]);
  });

  it("keeps to its size, and a new link stops the old one", async () => {
    const { share, token } = await shared();
    await joinModelShare(ana, token, client);
    expect(await statusOf(() => joinModelShare(bo, token, client))).toBe(409);
    const next = await updateModelShare(owner, { id: share.id, link: "new", maxMembers: 5 }, client);
    expect(await statusOf(() => previewInvite(bo, token))).toBe(404);
    await joinModelShare(bo, next.token!, client);
    expect((await ownedShares(owner.id))[0].members.map((m) => m.name)).toEqual(["Ana", "bo"]);
  });

  it("lets only the owner change or delete it, and ends it for everyone", async () => {
    const { share, token } = await shared();
    await joinModelShare(ana, token, client);
    expect(await statusOf(() => updateModelShare(ana, { id: share.id, perDay: 999 }, client))).toBe(404);
    expect(await statusOf(() => deleteModelShare(ana, share.id, client))).toBe(404);
    expect(await statusOf(() => joinModelShare(owner, token, client))).toBe(409);
    await deleteModelShare(owner, share.id, client);
    expect(await memberConnections(ana.id)).toEqual([]);
  });

  it("doesn't exist while NEURALGTR_SHARED_MODELS is off", async () => {
    const { token } = await shared();
    await joinModelShare(ana, token, client);
    vi.stubEnv("NEURALGTR_SHARED_MODELS", "");
    expect(() => requireSharedModels()).toThrow(AccountError);
    expect(await memberConnections(ana.id)).toEqual([]);
  });
});
