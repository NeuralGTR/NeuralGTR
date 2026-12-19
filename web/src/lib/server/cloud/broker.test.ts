import { randomBytes } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DELETE, GET, POST } from "@/app/api/cloud/runs/route";
import { FakeProvider } from "@/lib/cloud/fake-provider";
import { decodeInvitation } from "@/lib/cloud/protocol";
import { RUN_MS } from "@/lib/cloud/worker-tools";

import { get, resetDatabaseForTests, run } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { createUser, signIn } from "../accounts/store";
import { sweep, type CloudRun } from "./broker";
import { cloudProvider } from "./providers";

// The broker's rules (docs/product/cloud-coding.md#caps-and-cost), through the route the page calls, with the fake
// provider and the real database.

const client = { ip: "127.0.0.1", userAgent: "test" };
const PW = "correct horse battery";
const ENV = ["NEURALGTR_CLOUD_CODING", "NEURALGTR_CLOUD_PROVIDER", "NEURALGTR_PHONE_RELAY", "NEURALGTR_CLOUD_RUNS_PER_DAY", "NEURALGTR_CLOUD_ACCOUNT_CAP_USD", "NEURALGTR_CLOUD_SERVER_CAP_USD", "NEURALGTR_CLOUD_MAX_RUNS", "NEURALGTR_HOSTING_BUDGET_USD", "NEURALGTR_CLOUD_WORKER_VERSION", "MODAL_TOKEN_ID", "MODAL_TOKEN_SECRET"];

let fake: FakeProvider;
beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
  process.env.NEURALGTR_CLOUD_CODING = "on";
  process.env.NEURALGTR_CLOUD_PROVIDER = "fake";
  process.env.NEURALGTR_PHONE_RELAY = "on";
  fake = cloudProvider()!.provider as FakeProvider;
  for (const id of fake.alive()) await fake.delete(id);
});
afterEach(() => {
  for (const k of ENV) delete process.env[k];
});

async function signedIn(email: string) {
  await createUser({ email, password: PW }, client);
  const s = await signIn(email, PW, client);
  if (s.kind !== "session") throw new Error("expected a session");
  return `ngtr_session=${s.token}`;
}

const b64u = (n: number) => randomBytes(n).toString("base64url");
const body = (o: Record<string, unknown> = {}) => ({
  repo: "https://github.com/example/project",
  commit: "a".repeat(40),
  room: b64u(16),
  key: b64u(32),
  session: b64u(16),
  ...o,
});
const req = (method: string, cookie: string, data?: unknown, query = "") =>
  new Request(`http://localhost:3000/api/cloud/runs${query}`, {
    method,
    headers: { cookie, "content-type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
const start = async (cookie: string, o?: Record<string, unknown>) => {
  const res = await POST(req("POST", cookie, body(o)));
  return { status: res.status, ...((await res.json()) as { run?: CloudRun; error?: string }) };
};
const stop = async (cookie: string, id: string) => {
  const res = await DELETE(req("DELETE", cookie, undefined, `?id=${id}`));
  return { status: res.status, ...((await res.json()) as { run?: CloudRun; error?: string }) };
};
const runs = async (cookie: string) => ((await (await GET(req("GET", cookie))).json()) as { runs: CloudRun[] }).runs;
/** As if `ms` passed since the run started: what a crashed client or broker leaves behind. */
const age = (id: string, ms: number) => run("UPDATE cloud_runs SET created_at = created_at - ?, expires_at = expires_at - ? WHERE id = ?", ms, ms, id);

describe("the cloud runs route", () => {
  it("answers 404 with the flag off, and 503 with no provider", async () => {
    const me = await signedIn("a@example.com");
    delete process.env.NEURALGTR_CLOUD_CODING;
    expect((await GET(req("GET", me))).status).toBe(404);
    expect((await POST(req("POST", me, body()))).status).toBe(404);
    expect((await DELETE(req("DELETE", me, undefined, "?id=x"))).status).toBe(404);
    process.env.NEURALGTR_CLOUD_CODING = "on";
    process.env.NEURALGTR_CLOUD_PROVIDER = "";
    expect((await start(me)).status).toBe(503);
  });

  it("needs a signed-in account and the relay", async () => {
    expect((await POST(req("POST", "", body()))).status).toBe(401);
    const me = await signedIn("a@example.com");
    process.env.NEURALGTR_PHONE_RELAY = "off";
    expect((await start(me)).status).toBe(503);
    expect(fake.alive()).toEqual([]);
  });

  it("starts a sandbox with an invitation for this run, and keeps none of it", async () => {
    const me = await signedIn("a@example.com");
    const b = body();
    const res = await POST(req("POST", me, b));
    const { run: r } = (await res.json()) as { run: CloudRun };
    expect(r).toMatchObject({ state: "running", cleanedAt: null, reservedMicros: fake.quote(RUN_MS) });
    expect(r.expiresAt - r.createdAt).toBe(RUN_MS);
    const invite = decodeInvitation(fake.spec(r.id)!.invite)!;
    expect(invite).toMatchObject({ run: r.id, session: b.session, room: b.room, key: b.key, commit: b.commit, origin: "http://localhost:3000", expiresAt: r.expiresAt });
    expect(fake.spec(r.id)).toMatchObject({ repo: b.repo, commit: b.commit, expiresAt: r.expiresAt });
    // Nothing about the repository, the commit or the pairing is in the database.
    const row = JSON.stringify(await get("SELECT * FROM cloud_runs WHERE id = ?", r.id));
    for (const v of [b.repo, b.commit, b.room, b.key, b.session]) expect(row).not.toContain(v);
  });

  it("refuses what isn't a public https repository and a full commit", async () => {
    const me = await signedIn("a@example.com");
    for (const o of [
      { repo: "http://github.com/a/b" },
      { repo: "https://user:pw@github.com/a/b" },
      { repo: "file:///etc" },
      { repo: "https://github.com/a/b?x=1" },
      { repo: "https://localhost/a" },
      { repo: "--upload-pack=x" },
      { commit: "main" },
      { commit: "a".repeat(39) },
      { room: "short" },
      { key: "k" },
      { session: "" },
    ])
      expect((await start(me, o)).status).toBe(400);
    expect(fake.alive()).toEqual([]);
  });

  it("allows one run per account, and none while its cleanup is unconfirmed", async () => {
    const me = await signedIn("a@example.com");
    const first = await start(me);
    expect((await start(me)).status).toBe(409);
    // The stop's delete fails, and so does the one the next start's sweep tries.
    fake.fault("delete", "fail", 2);
    const stopped = await stop(me, first.run!.id);
    expect(stopped.run).toMatchObject({ state: "stopping", cleanedAt: null });
    expect((await start(me)).status).toBe(409);
    // The next request's sweep finishes the cleanup and confirms it with the provider.
    expect(await runs(me)).toMatchObject([{ id: first.run!.id, state: "ended", cleanedAt: expect.any(Number) }]);
    expect(fake.alive()).toEqual([]);
    expect((await start(me)).status).toBe(200);
  });

  it("refuses two starts at once from one account (a second tab or a direct request)", async () => {
    const me = await signedIn("a@example.com");
    const results = await Promise.all([start(me), start(me), start(me)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(fake.alive()).toHaveLength(1);
  });

  it("confirms the deletion on stop and charges for the time it ran", async () => {
    const me = await signedIn("a@example.com");
    const { run: r } = await start(me);
    await age(r!.id, 5 * 60_000 + 1);
    const { run: done } = await stop(me, r!.id);
    expect(done).toMatchObject({ state: "ended", cleanedAt: expect.any(Number), chargedMicros: fake.quote(5 * 60_000 + 1) });
    expect(fake.alive()).toEqual([]);
    // Stopping again changes nothing.
    expect((await stop(me, r!.id)).run).toEqual(done);
  });

  it("won't stop another account's run", async () => {
    const me = await signedIn("a@example.com");
    const other = await signedIn("b@example.com");
    const { run: r } = await start(me);
    expect((await stop(other, r!.id)).status).toBe(404);
    expect(fake.alive()).toEqual([r!.id]);
  });

  it("deletes a run whose client went away once it expires", async () => {
    const me = await signedIn("a@example.com");
    const { run: r } = await start(me);
    await age(r!.id, RUN_MS + 1);
    expect(await runs(me)).toMatchObject([{ state: "ended", cleanedAt: expect.any(Number), chargedMicros: fake.quote(RUN_MS) }]);
    expect(fake.alive()).toEqual([]);
  });

  it("deletes a run the server stopped in the middle of starting, and sweeping again does no harm", async () => {
    const me = await signedIn("a@example.com");
    const userId = (await get<{ id: string }>("SELECT id FROM users"))!.id;
    // The broker claimed the run and the provider made the sandbox, then the server went down before it said so.
    const id = "run_crashedbrokerabcdefg";
    const now = Date.now();
    await run(
      "INSERT INTO cloud_runs (id, user_id, provider, state, created_at, expires_at, reserved_micros) VALUES (?, ?, 'fake', 'starting', ?, ?, 9000)",
      id,
      userId,
      now - 5 * 60_000,
      now + RUN_MS,
    );
    await fake.create({ id, repo: "https://github.com/example/project", commit: "a".repeat(40), expiresAt: now + RUN_MS, invite: "" }, new AbortController().signal);
    expect(await sweep(fake, "fake")).toBe(0);
    expect(await sweep(fake, "fake")).toBe(0);
    expect(fake.alive()).toEqual([]);
    expect(await runs(me)).toMatchObject([{ id, state: "ended", cleanedAt: expect.any(Number) }]);
  });

  it("leaves nothing when the provider fails halfway or before it starts", async () => {
    const me = await signedIn("a@example.com");
    for (const how of ["halfway", "fail"] as const) {
      fake.fault("create", how);
      expect((await start(me)).status).toBe(502);
      expect(fake.alive()).toEqual([]);
    }
    expect((await runs(me)).every((r) => r.state === "ended" && r.cleanedAt)).toBe(true);
    expect((await start(me)).status).toBe(200);
  });

  it("holds the daily cap", async () => {
    process.env.NEURALGTR_CLOUD_RUNS_PER_DAY = "2";
    const me = await signedIn("a@example.com");
    for (let i = 0; i < 2; i++) await stop(me, (await start(me)).run!.id);
    expect((await start(me)).status).toBe(429);
  });

  it("reserves the full maximum against the account's and the server's monthly cap", async () => {
    const perRun = fake.quote(RUN_MS) / 1_000_000;
    const me = await signedIn("a@example.com");
    const other = await signedIn("b@example.com");
    process.env.NEURALGTR_CLOUD_ACCOUNT_CAP_USD = String(perRun * 1.5);
    const { run: r } = await start(me);
    // Stopped at once, it's charged a minute, so a second run's full maximum fits again only below the cap.
    await stop(me, r!.id);
    expect((await start(me)).status).toBe(200);
    process.env.NEURALGTR_CLOUD_ACCOUNT_CAP_USD = "10";
    process.env.NEURALGTR_CLOUD_SERVER_CAP_USD = String(perRun * 1.5);
    expect((await start(other)).status).toBe(429);
  });

  it("holds the server's open-run cap", async () => {
    process.env.NEURALGTR_CLOUD_MAX_RUNS = "1";
    const me = await signedIn("a@example.com");
    const other = await signedIn("b@example.com");
    await start(me);
    expect((await start(other)).status).toBe(503);
  });

  it("offers Modal only with its keys and a worker version, and starts nothing past the hosting budget", async () => {
    const me = await signedIn("a@example.com");
    process.env.NEURALGTR_CLOUD_PROVIDER = "modal";
    expect((await start(me)).status).toBe(503);
    process.env.MODAL_TOKEN_ID = "ak-test";
    process.env.MODAL_TOKEN_SECRET = "as-test";
    process.env.NEURALGTR_CLOUD_WORKER_VERSION = "not a version";
    expect((await start(me)).status).toBe(503);
    process.env.NEURALGTR_CLOUD_WORKER_VERSION = "1.2.3";
    expect(cloudProvider()?.provider.label).toBe("Modal");
    // The budget is checked before Modal is called: nothing here reaches it.
    process.env.NEURALGTR_HOSTING_BUDGET_USD = "0";
    expect((await start(me)).status).toBe(429);
    expect(await runs(me)).toEqual([]);
  });
});

