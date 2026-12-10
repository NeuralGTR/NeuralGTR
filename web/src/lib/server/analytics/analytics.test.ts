import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as choice } from "@/app/api/analytics/choice/route";
import { POST as collect } from "@/app/api/analytics/route";
import { parseReportQuery } from "@/lib/analytics/report";
import { all, resetDatabaseForTests } from "@/lib/server/accounts/db";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";
import { createUser, startSession } from "@/lib/server/accounts/store";

import { SESSION_GAP_MS, people, report } from "./store";

const SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

/** A beacon as the page sends it (text/plain, so no preflight), from a browser with these cookies. */
function send(beacon: object, opts: { cookie?: string; headers?: Record<string, string> } = {}) {
  return collect(
    new Request("http://localhost:3000/api/analytics", {
      method: "POST",
      headers: { "content-type": "text/plain", origin: "http://localhost:3000", host: "localhost:3000", "user-agent": SAFARI, ...(opts.cookie ? { cookie: opts.cookie } : {}), ...opts.headers },
      body: JSON.stringify(beacon),
    }),
  );
}

/** The visitor cookie a reply set, as the browser would send it back. */
const visitorCookie = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("ngtr_vid="))?.split(";")[0];

const rows = () => all<{ kind: string; path: string; entry: number; referrer_host: string; utm_campaign: string; session: string }>("SELECT * FROM analytics_events ORDER BY id");

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.NEURALGTR_ANALYTICS;
});

describe("collecting", () => {
  it("counts a first page, sets an httpOnly visitor cookie, and keeps where the visit came from on its first page only", async () => {
    const first = await send({ k: "pageview", p: "/", r: "https://www.google.com/search?q=private+ai", u: { campaign: "launch" }, w: 1440 });
    expect(first.status).toBe(204);
    const vid = visitorCookie(first);
    expect(vid).toBeTruthy();
    expect(first.headers.getSetCookie()[0]).toContain("HttpOnly");
    await send({ k: "pageview", p: "/features", r: "http://localhost:3000/" }, { cookie: vid });
    const r = await rows();
    expect(r.map((x) => [x.path, x.entry, x.referrer_host, x.utm_campaign])).toEqual([
      ["/", 1, "google.com", "launch"],
      ["/features", 0, "", ""],
    ]);
    expect(r[0].session).toBe(r[1].session);
    // The search words never reach the table.
    expect(JSON.stringify(await all("SELECT * FROM analytics_events"))).not.toContain("private");
  });

  it("starts a new visit after 30 quiet minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const vid = visitorCookie(await send({ k: "pageview", p: "/" }));
    vi.setSystemTime(Date.now() + SESSION_GAP_MS + 1000);
    await send({ k: "pageview", p: "/faq" }, { cookie: vid });
    const r = await rows();
    expect(r[1].entry).toBe(1);
    expect(r[1].session).not.toBe(r[0].session);
  });

  it("counts nothing for a browser that opted out, sends Global Privacy Control, is a crawler, or is another site", async () => {
    expect(visitorCookie(await send({ k: "pageview", p: "/" }, { cookie: "ngtr_analytics=off" }))).toBeUndefined();
    await send({ k: "pageview", p: "/" }, { headers: { "sec-gpc": "1" } });
    await send({ k: "pageview", p: "/" }, { headers: { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" } });
    const cross = await send({ k: "pageview", p: "/" }, { headers: { origin: "https://evil.io", "sec-fetch-site": "cross-site" } });
    expect(cross.status).toBe(204);
    process.env.NEURALGTR_ANALYTICS = "off";
    await send({ k: "pageview", p: "/" });
    expect(await rows()).toEqual([]);
  });

  it("starts a new visit when the visitor comes back from a campaign link, crediting it", async () => {
    const vid = visitorCookie(await send({ k: "pageview", p: "/" }));
    await send({ k: "pageview", p: "/", u: { campaign: "launch" } }, { cookie: vid });
    await send({ k: "pageview", p: "/faq", r: "http://localhost:3000/" }, { cookie: vid });
    const r = await rows();
    expect(r.map((x) => [x.entry, x.utm_campaign])).toEqual([
      [1, ""],
      [1, "launch"],
      [0, ""],
    ]);
    expect(r[2].session).toBe(r[1].session);
  });

  it("drops an event that arrives before any counted page", async () => {
    await send({ k: "event", p: "/app", n: "voice_started" });
    expect(await rows()).toEqual([]);
  });

  it("turning analytics off deletes what was stored for that browser and clears its cookie", async () => {
    const vid = visitorCookie(await send({ k: "pageview", p: "/" }));
    await send({ k: "pageview", p: "/x" });
    const res = await choice(
      new Request("https://neuralgtr.com/api/analytics/choice", {
        method: "POST",
        headers: { origin: "https://neuralgtr.com", host: "neuralgtr.com", cookie: vid!, "content-type": "application/json" },
        body: JSON.stringify({ on: false }),
      }),
    );
    expect(await res.json()).toEqual({ on: false, forgotten: 1 });
    const set = res.headers.getSetCookie();
    expect(set[0]).toMatch(/^ngtr_analytics=off;.*Domain=neuralgtr\.com/);
    expect(set[0]).not.toContain("HttpOnly");
    expect(set.some((c) => /ngtr_vid=;.*Max-Age=0/.test(c))).toBe(true);
    // The other browser's page is still there.
    expect((await rows()).map((r) => r.path)).toEqual(["/x"]);
  });
});

describe("the report", () => {
  it("counts visitors, visits, bounces and pages, and filters by country", async () => {
    const a = visitorCookie(await send({ k: "pageview", p: "/" }));
    await send({ k: "pageview", p: "/faq" }, { cookie: a });
    await send({ k: "leave", p: "/faq", v: 4000 }, { cookie: a });
    await send({ k: "event", p: "/faq", n: "download", o: { system: "mac" } }, { cookie: a });
    await send({ k: "vital", p: "/", n: "LCP", v: 3000 }, { cookie: a });
    await send({ k: "pageview", p: "/" }); // a second browser, one page: a bounce

    const r = await report(parseReportQuery(new URLSearchParams("range=24h&tz=Europe/Berlin")));
    expect(r.totals).toMatchObject({ visitors: 2, visits: 2, pageviews: 3, bounceRate: 0.5 });
    expect(r.pages.map((p) => [p.key, p.visitors])).toEqual([
      ["/", 2],
      ["/faq", 1],
    ]);
    expect(r.pages.find((p) => p.key === "/faq")?.timeOnPage).toBe(4000);
    expect(r.exitPages.map((p) => p.key).sort()).toEqual(["/", "/faq"]);
    expect(r.events).toEqual([{ name: "download", events: 1, visitors: 1, props: [{ key: "system", value: "mac", events: 1 }] }]);
    expect(r.vitals[0]).toMatchObject({ name: "LCP", p75: 3000, samples: 1, good: 0, poor: 0 });
    expect(r.series.length).toBeGreaterThanOrEqual(24);
    expect(r.series.reduce((s, b) => s + b.pageviews, 0)).toBe(3);
    // Without Cloudflare the country is unknown (""), so a filter on a real country finds nobody.
    const de = await report(parseReportQuery(new URLSearchParams("range=24h&f.country=DE")));
    expect(de.totals.visitors).toBe(0);
    const none = await report(parseReportQuery(new URLSearchParams("range=24h&f.country=")));
    expect(none.totals.visitors).toBe(2);
  });
});

describe("people using the app", () => {
  const ask = (range = "7d") => people(parseReportQuery(new URLSearchParams(`range=${range}&tz=UTC`)));

  it("counts guests and signed-in people once each, and never which account", async () => {
    const client = { ip: "203.0.113.7", userAgent: SAFARI };
    const user = await createUser({ email: "ada@example.com", name: "Ada", password: "a long enough passphrase 42" }, client);
    const session = `ngtr_session=${await startSession(user, client, "password")}`;

    const guest = visitorCookie(await send({ k: "pageview", p: "/app" }));
    await send({ k: "pageview", p: "/app/code" }, { cookie: guest });
    await send({ k: "event", p: "/app", n: "chat_started", o: { provider: "hosted" } }, { cookie: guest });
    // Someone who starts as a guest and then signs in is one signed-in person.
    const joined = visitorCookie(await send({ k: "pageview", p: "/app" }));
    await send({ k: "pageview", p: "/app" }, { cookie: `${joined}; ${session}` });
    // A session that isn't one is a guest, and a website visit isn't a use of the app.
    await send({ k: "pageview", p: "/app" }, { cookie: "ngtr_session=made-up-token-made-up-token" });
    await send({ k: "pageview", p: "/" }, { cookie: session });

    const r = await ask();
    expect(r.now).toEqual({ total: 3, signedIn: 1, guests: 2, unknown: 0 });
    expect(r.live).toBe(3);
    expect(r.series.reduce((n, b) => n + b.total, 0)).toBe(3);
    expect(Object.fromEntries(r.did.map((d) => [d.id, d.people]))).toEqual({ app: 3, site: 1, chat_started: 1 });
    // Asked only when the app is opened, and the account is nowhere in the table.
    const stored = await all<{ kind: string; area: string; signed_in: number | null }>("SELECT * FROM analytics_events");
    expect(stored.filter((x) => x.kind !== "pageview" || x.area !== "app").every((x) => x.signed_in === null)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain(user.id);
  });

  it("keeps rows from before the split as not known, and compares today with the same hours yesterday", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T20:00:00Z"));
    await send({ k: "pageview", p: "/app" }); // yesterday, later than now: not in the comparison
    vi.setSystemTime(new Date("2026-12-09T09:00:00Z"));
    await send({ k: "pageview", p: "/app" });
    await all("UPDATE analytics_events SET signed_in = NULL");
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    await send({ k: "pageview", p: "/app" });
    const today = await ask("today");
    expect([today.now.total, today.before]).toEqual([1, 1]);
    expect((await ask()).now).toEqual({ total: 3, signedIn: 0, guests: 1, unknown: 2 });
  });
});
