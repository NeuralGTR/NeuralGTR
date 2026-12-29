import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { appendLog, LOG_MAX_BYTES, logConsole, tailLog } from "./log-file.js";

const dir = () => mkdtempSync(path.join(os.tmpdir(), "ngtr-log-"));

afterEach(() => vi.restoreAllMocks());

describe("the desktop log file", () => {
  it("writes one timestamped entry per call, indenting the lines of a stack", () => {
    const file = path.join(dir(), "logs", "main.log");
    appendLog(file, "error", "Error: boom\n    at x (a.js:1)\n");
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z error Error: boom\n {4} {4}at x \(a\.js:1\)\n$/);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("moves a full file aside, so at most two halves are kept, and the tail reaches into the older one", () => {
    const file = path.join(dir(), "main.log");
    writeFileSync(file, `${"old line\n".repeat(LOG_MAX_BYTES / 9 + 10)}`);
    appendLog(file, "warn", "new line");
    expect(readFileSync(file, "utf8")).toMatch(/warn new line\n$/);
    expect(readFileSync(`${file}.1`, "utf8").startsWith("old line")).toBe(true);
    expect(tailLog(file, 2).split("\n")).toEqual(["old line", expect.stringMatching(/warn new line$/)]);
  });

  it("never throws, even where it can't write", () => {
    expect(() => appendLog("/nonexistent-root-folder/x/main.log", "error", "x")).not.toThrow();
    expect(tailLog("/nonexistent-root-folder/x/main.log")).toBe("");
  });

  it("copies console errors and warnings into the log and still prints them", () => {
    const file = path.join(dir(), "main.log");
    const printed: unknown[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void printed.push(a));
    vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void printed.push(a));
    logConsole(file);
    console.error("Couldn't start", new Error("EADDRINUSE"));
    console.warn("slow");
    expect(printed).toHaveLength(2);
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/error Couldn't start Error: EADDRINUSE/);
    expect(text).toMatch(/warn slow/);
  });
});
