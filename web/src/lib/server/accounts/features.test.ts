import { beforeEach, describe, expect, it } from "vitest";

import { ACCOUNT_FEATURES, type AccountFeature } from "@/lib/accounts/features";
import { GET as session } from "@/app/api/auth/session/route";
import { POST as setFeature } from "@/app/api/account/features/route";
import { GET as providers } from "@/app/api/providers/route";
import { GET as sync, POST as pushSync } from "@/app/api/sync/route";
import { GET as schedules } from "@/app/api/schedules/route";
import { GET as shared } from "@/app/api/shared/route";
import { requestConnections, accountSearch } from "@/lib/server/providers/context";
import { saveConnection } from "@/lib/server/providers/store";

import { resetDatabaseForTests } from "./db";
import { resetRateLimitsForTests } from "./http";
import { createUser, signIn } from "./store";

/** Settings → Your data in a browser (docs/product/accounts.md#through-your-account), through the real routes. */
const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
let jar: Map<string, string>;
let userId: string;

const request = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  new Request(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "content-type": "application/json", ...init.headers },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
/** Keeps a reply's cookies, as a browser does. */
const keep = (res: Response) => {
  for (const line of res.headers.getSetCookie()) {
    const [name, value] = line.split(";")[0].split("=");
    if (/max-age=0\b/i.test(line)) jar.delete(name);
    else jar.set(name, value);
  }
  return res;
};
const turn = async (feature: unknown, on: unknown) => keep(await setFeature(request("/api/account/features", { method: "POST", body: { feature, on } })));

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  userId = (await createUser({ email: "a@x.io", password: PW }, client)).id;
  const s = await signIn("a@x.io", PW, client);
  if (s.kind !== "session") throw new Error("expected a session");
  jar = new Map([["ngtr_session", s.token]]);
});

describe("what goes through the account in a browser", () => {
  const routes: Record<AccountFeature, () => Promise<Response>> = {
    providers: () => providers(request("/api/providers")),
    sync: () => sync(request("/api/sync?since=0")),
    schedules: () => schedules(request("/api/schedules")),
    sharing: () => shared(request("/api/shared")),
  };

  it.each([...ACCOUNT_FEATURES])("refuses %s while it is off, and nothing else, until it is on again", async (feature) => {
    expect((await turn(feature, false)).status).toBe(200);
    expect(((await (await session(request("/api/auth/session"))).json()) as { features: object }).features).toMatchObject({ [feature]: false });
    for (const f of ACCOUNT_FEATURES) expect((await routes[f]()).status, f).toBe(f === feature ? 403 : 200);
    expect(((await (await routes[feature]()).json()) as { error: string }).error).toMatch(/turned off in this browser in Settings → Your data/);
    await turn(feature, true);
    expect(jar.has("ngtr_features_off")).toBe(false);
    expect((await routes[feature]()).status).toBe(200);
  });

  it("takes no synced data while sync is off", async () => {
    await turn("sync", false);
    expect((await pushSync(request("/api/sync", { method: "POST", body: { changes: [] } }))).status).toBe(403);
  });

  it("keeps the account's provider keys and search engine out of this browser's chats while they are off", async () => {
    await saveConnection(userId, { id: "own", kind: "openai", label: "Mine", baseUrl: "https://api.openai.com/v1", key: "sk-test-1234567890", models: ["m"] });
    const on = await requestConnections(request("/api/chat"), { id: userId });
    expect(on.length).toBe(1);
    await turn("providers", false);
    expect(await requestConnections(request("/api/chat"), { id: userId })).toEqual([]);
    expect(await accountSearch(request("/api/chat"), { id: userId })).toBeNull();
  });

  it("keeps the choice alive: the session check renews its cookie", async () => {
    await turn("sharing", false);
    expect((await session(request("/api/auth/session"))).headers.getSetCookie().join()).toMatch(/ngtr_features_off=sharing.*Max-Age=34560000/);
  });

  it("refuses another site, a signed-out browser and an unknown switch", async () => {
    expect((await setFeature(request("/api/account/features", { method: "POST", body: { feature: "sync", on: false }, headers: { "sec-fetch-site": "cross-site" } }))).status).toBe(403);
    expect((await turn("telemetry", false)).status).toBe(400);
    expect((await turn("sync", "no")).status).toBe(400);
    jar.clear();
    expect((await turn("sync", false)).status).toBe(401);
  });
});
