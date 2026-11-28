import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { emptyView, type HostView } from "../protocol";
import type { CodeSession } from "../protocol";
import { bugReport, diagnose, hostState, LOG_MAX_BYTES, logTo, redact, tailLog } from "./diagnostics";

const HOME = "/Users/someone";

afterEach(() => vi.unstubAllEnvs());

describe("redact", () => {
  it.each([
    ["/Users/someone/dev/app/src/x.ts:12", "~/dev/app/src/x.ts:12"],
    ["proxy http://alice:hunter2@proxy.corp:3128 refused", "proxy http://<user>:<password>@proxy.corp:3128 refused"],
    ["Authorization: Bearer abcdefghijklmnop", "Authorization: <hidden>"],
    ['{"x-api-key":"sk-ant-api03-abcdefghijklmnopqrstu"}', '{"x-api-key":"<hidden>"}'],
    ["got 401 for key sk-proj-abcdefghijklmnopqrstuvwx", "got 401 for key <key>"],
    ["gsk_abcdefghijklmnopqrstuv and hf_abcdefghijklmnopqrstuv", "<key> and <key>"],
    ["AIzaSyA-abcdefghijklmnopqrstuvwxyz012345", "<key>"],
    ["GET https://api.example/v1?model=x&key=secret123&q=1", "GET https://api.example/v1?model=x&key=<hidden>&q=1"],
    ["token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop", "token <token>"],
    ["signed in as someone@example.com", "signed in as <email>"],
    // Left alone: ordinary words, versions, short ids.
    ["session s-12 model gtr-1-9b-ft-chat v0.4.1", "session s-12 model gtr-1-9b-ft-chat v0.4.1"],
  ])("%s → %s", (input, want) => {
    expect(redact(input, HOME)).toBe(want);
  });
});

const session = (id: string, title: string): CodeSession => ({ id, projectId: "p", title, createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask" });
const view = (): HostView => ({
  ...emptyView(),
  loaded: true,
  sessions: { a: session("a", "Fix the payroll export for ACME"), b: session("b", "Other") },
  running: { a: { pending: { toolId: "t1" }, queue: [] } },
  seq: 42,
});

describe("host state and the bug report", () => {
  it("states counts and states, and titles only when asked", () => {
    const s = hostState(view());
    expect(s).toMatchObject({ loaded: true, sessions: 2, running: [{ session: "a", waitingForAnswer: true, queued: 0 }], eventSeq: 42 });
    expect(JSON.stringify(s)).not.toContain("payroll");
    expect(hostState(view(), true).running[0]).toMatchObject({ title: "Fix the payroll export for ACME" });
  });

  it("a report is private by default: no titles, no home path, no secrets from the log", () => {
    const log = `2026-11-28T10:00:00Z error ${HOME}/proj: 401 from https://api.x/v1 with Bearer abcdefghijklmnopqrst for someone@example.com`;
    const report = bugReport({ app: "ngtr", facts: { version: "0.4.1", project: `${HOME}/proj` }, host: hostState(view()), log, withTitles: false }, HOME);
    expect(report).toContain("# ngtr bug report");
    expect(report).toContain('"version": "0.4.1"');
    expect(report).toContain('"waitingForAnswer": true');
    for (const leak of ["payroll", HOME, "abcdefghijklmnopqrst", "someone@example.com"]) expect(report).not.toContain(leak);
    expect(report).toContain("~/proj");
  });

  it("the agent host's report adds its network settings without the proxy password", async () => {
    vi.stubEnv("NEURALGTR_PROXY", "http://alice:hunter2@proxy.corp:3128");
    const report = String(await diagnose(view(), { what: "report", app: "NeuralGTR Desktop", facts: {}, log: "", titles: false }));
    expect(report).toContain("proxy.corp:3128");
    expect(report).not.toContain("hunter2");
    expect(await diagnose(null, { what: "state" })).toBeNull();
  });

  it("a CPU profile is DevTools' JSON", async () => {
    const profile = JSON.parse(String(await diagnose(null, { what: "cpu-profile", ms: 150 }))) as { nodes: unknown[] };
    expect(profile.nodes.length).toBeGreaterThan(0);
  });
});

describe("log files", () => {
  it("rotate at the limit and the tail reaches into the older half", () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), "ngtr-diag-")), "ngtr.log");
    writeFileSync(file, "old\n".repeat(LOG_MAX_BYTES / 4 + 10));
    const log = logTo(file);
    log("warn", "new");
    expect(readFileSync(file, "utf8")).toMatch(/^\S+Z warn new\n$/);
    expect(readFileSync(`${file}.1`, "utf8").startsWith("old")).toBe(true);
    expect(tailLog(file, 2).split("\n")).toEqual(["old", expect.stringMatching(/warn new$/)]);
    log("error", "boom", new Error("bad"), { a: 1 });
    expect(readFileSync(file, "utf8")).toMatch(/error boom Error: bad\n {4}[^]*\{"a":1\}\n$/);
    expect(() => logTo("/nonexistent-root/x.log")("warn", "x")).not.toThrow();
  });
});
