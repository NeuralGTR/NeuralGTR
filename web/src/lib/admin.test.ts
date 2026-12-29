import { describe, expect, it } from "vitest";

import { consolePath, consoleRewrite, parseConsolePath, routeOfPathname } from "./admin-routes";
import { csvCell, toCsv } from "./csv";
import { LATENCY_BUCKETS, bucketOf, describeFailure, percentile, serverLabel, statusOf, summarize, type CallRow } from "./health";
import { routeFor } from "./surface";

describe("console addresses", () => {
  it("parses sections and account pages", () => {
    expect(parseConsolePath([])).toEqual({ section: "overview" });
    expect(parseConsolePath(["system"])).toEqual({ section: "system" });
    expect(parseConsolePath(["users", "abc-123"])).toEqual({ section: "users", userId: "abc-123" });
    for (const bad of [["nope"], ["overview"], ["audit", "x"], ["users", "a", "b"], ["users", "<script>"]]) expect(parseConsolePath(bad)).toBeNull();
  });

  it("builds and reads paths on both hosts", () => {
    expect(consolePath("", { section: "overview" })).toBe("/");
    expect(consolePath("/admin", { section: "overview" })).toBe("/admin");
    expect(consolePath("", { section: "users", userId: "u1" })).toBe("/users/u1");
    expect(consolePath("/admin", { section: "staff" })).toBe("/admin/staff");
    expect(routeOfPathname("/admin", "/admin/users/u1")).toEqual({ section: "users", userId: "u1" });
    expect(routeOfPathname("", "/audit")).toEqual({ section: "audit" });
    expect(routeOfPathname("/admin", "/administrator")).toBeNull();
  });

  it("rewrites section paths on the console's own host", () => {
    expect(consoleRewrite("/users/u1")).toBe("/admin/users/u1");
    expect(consoleRewrite("/login")).toBeNull();
    expect(routeFor("admin", "/users/u1")).toEqual({ action: "rewrite", to: "/admin/users/u1" });
    expect(routeFor("admin", "/system")).toEqual({ action: "rewrite", to: "/admin/system" });
    expect(routeFor("app", "/users/u1")).toEqual({ action: "serve" });
  });
});

describe("csv", () => {
  it("quotes and defuses formulas", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [[1, "x\ny"]])).toBe('a,b\r\n1,"x\ny"\r\n');
  });
});

describe("health math", () => {
  const row = (service: string, minute: number, calls: number, errors: number, ms: number): CallRow => {
    const buckets = new Array(LATENCY_BUCKETS.length + 1).fill(0);
    buckets[bucketOf(ms)] = calls;
    return { service, minute, calls, errors, totalMs: ms * calls, maxMs: ms, buckets };
  };

  it("buckets latencies and reads percentiles", () => {
    expect(bucketOf(50)).toBe(0);
    expect(bucketOf(100)).toBe(0);
    expect(bucketOf(101)).toBe(1);
    expect(bucketOf(99_999)).toBe(LATENCY_BUCKETS.length);
    expect(percentile([], 0.5, 0)).toBeNull();
    expect(percentile([9, 1, 0, 0, 0, 0, 0, 0, 0, 0], 0.5, 200)).toBe(100);
    expect(percentile([9, 1, 0, 0, 0, 0, 0, 0, 0, 0], 0.95, 200)).toBe(200);
    expect(percentile([0, 0, 0, 0, 0, 0, 0, 0, 0, 1], 0.5, 90_000)).toBe(90_000);
  });

  it("gives each service a status", () => {
    expect(statusOf(0, 0, null)).toBe("idle");
    expect(statusOf(10, 0, 500)).toBe("ok");
    expect(statusOf(10, 1, 500)).toBe("degraded");
    expect(statusOf(10, 0, 45_000)).toBe("degraded");
    expect(statusOf(4, 2, 500)).toBe("down");
    expect(statusOf(2, 2, 500)).toBe("degraded");
  });

  it("summarizes a day of minute rows", () => {
    const now = Date.UTC(2026, 10, 25, 12, 30);
    const rows = [row("model", now - 5 * 60_000, 10, 0, 400), row("model", now - 3 * 3_600_000, 10, 5, 3000), row("search", now - 60_000, 3, 0, 80)];
    const s = summarize("model", rows, now);
    expect(s.calls).toBe(20);
    expect(s.errors).toBe(5);
    expect(s.status).toBe("ok");
    expect(s.lastHour.calls).toBe(10);
    expect(s.hourly).toHaveLength(24);
    expect(s.hourly.reduce((a, h) => a + h.calls, 0)).toBe(20);
    expect(summarize("embedding", rows, now).status).toBe("idle");
  });

  it("describes failures without their messages", () => {
    expect(describeFailure(502)).toBe("HTTP 502");
    expect(describeFailure(null, Object.assign(new Error("http://x/?q=secret"), { cause: { code: "ECONNREFUSED" } }))).toBe("ECONNREFUSED");
    expect(describeFailure(null, Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe("timed out");
    expect(describeFailure(null, { code: "has spaces in it" })).toBe("network error");
    expect(serverLabel("http://user:pw@gpu:8090/v1?q=1")).toBe("gpu:8090");
    expect(serverLabel("not a url")).toBe("");
  });
});
