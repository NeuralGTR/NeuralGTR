import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { localCalls, localProject } from "./local-calls";
import { flatpakSpawnArgs } from "./rules";
import { MIN_SECRET_CHARS, Secrets, redact, secretName, unfinished } from "./secrets";

const VALUE = "sk_test_9f/+Zq7=long";

describe("secret names", () => {
  it("takes a key's own name and refuses what changes how programs run", () => {
    expect(secretName("STRIPE_TEST_KEY")).toBe("STRIPE_TEST_KEY");
    expect(secretName("NPM_TOKEN")).toBe("NPM_TOKEN");
    for (const bad of ["PATH", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "NODE_OPTIONS", "BASH_ENV", "GIT_SSH_COMMAND", "HTTPS_PROXY", "PYTHONPATH", "NEURALGTR_KEY"]) expect(() => secretName(bad), bad).toThrow(/how programs run/);
    for (const bad of ["", "lower", "A B", "X=1", "A\nB", "9KEY"]) expect(() => secretName(bad), bad).toThrow(/variable name/);
  });
});

describe("taking values out of text", () => {
  it("finds the value as it is and in the encodings programs print", () => {
    const s = { KEY: VALUE };
    for (const form of [VALUE, encodeURIComponent(VALUE), Buffer.from(VALUE).toString("base64"), Buffer.from(VALUE).toString("base64url"), Buffer.from(VALUE).toString("hex")])
      expect(redact(`a ${form} b`, s)).toBe("a [secret KEY] b");
    expect(redact(JSON.stringify({ k: 'quote"inside-it' }), { Q: 'quote"inside-it' })).toBe('{"k":"[secret Q]"}');
  });
  it("takes the longer of two overlapping values first, and holds back a half-printed one", () => {
    expect(redact("postgres://u:hunter22@db", { PASS: "hunter22", URL: "postgres://u:hunter22@db" })).toBe("[secret URL]");
    expect(unfinished(`log ${VALUE.slice(0, 9)}`, { KEY: VALUE })).toBe(9);
    expect(unfinished(`log ${VALUE}\n`, { KEY: VALUE })).toBe(0);
  });
});

describe("whose secret it is", () => {
  it("counts only for the session, call and name it was typed for, once", () => {
    const s = new Secrets();
    s.offer("s1", "c1", "KEY", VALUE);
    expect(s.env("s1")).toBeUndefined();
    expect(s.take("s2", "c1", "KEY")).toBe(false);
    expect(s.take("s1", "c2", "KEY")).toBe(false);
    expect(s.take("s1", "c1", "KEY")).toBe(true);
    expect(s.take("s1", "c1", "KEY")).toBe(false);
    expect(s.env("s1")).toEqual({ KEY: VALUE });
    expect(s.env("s2")).toBeUndefined();
    s.offer("s1", "c3", "KEY", "another-value");
    expect(s.take("s1", "c3", "OTHER")).toBe(false);
    s.forget("s1");
    expect(s.env("s1")).toBeUndefined();
  });
  it("refuses a value too short to hide", () => {
    expect(() => new Secrets().offer("s1", "c1", "KEY", "x".repeat(MIN_SECRET_CHARS - 1))).toThrow(/at least/);
  });
  it("never puts a value in the Flatpak helper's arguments", () => {
    expect(flatpakSpawnArgs("bash", ["-c", "x"], "/p", { PATH: "/bin" }, true)).toContain("--env-fd=3");
  });
});

describe("a session's commands", () => {
  let dir = "";
  let call: ReturnType<typeof localCalls>;
  let id = "";
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "secrets-"));
    const p = localProject(dir, "/nowhere");
    id = p.id;
    call = localCalls(p, path.join(dir, ".state"));
    await call("code:secret-offer", { project: id, session: "s1", callId: "c1", name: "API_KEY", value: VALUE });
    expect(await call("code:secret-take", { project: id, session: "s1", callId: "c1", name: "API_KEY" })).toBe(true);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const run = async (session: string | undefined, command: string, name = "run_command") => ((await call("code:tool", { project: id, session, name, args: { command } })) as { output: string }).output;
  const show = process.platform === "win32" ? "echo %API_KEY%" : 'echo "$API_KEY"';
  const save = process.platform === "win32" ? "echo %API_KEY%> .env" : 'echo "$API_KEY" > .env';

  it("have the value, and what they print or write comes back without it", async () => {
    expect(await run("s1", show)).toContain("[secret API_KEY]");
    await run("s1", save);
    expect(await readFile(path.join(dir, ".env"), "utf8")).toContain(VALUE);
    // Another session reads the file: it doesn't see the value either.
    const read = (await call("code:tool", { project: id, session: "s2", name: "read_file", args: { path: ".env" } })) as { output: string };
    expect(read.output).toContain("[secret API_KEY]");
    expect(JSON.stringify(read)).not.toContain(VALUE);
  });
  it("in the background too", async () => {
    const out = await run("s1", show, "start_background");
    expect(out).toContain("[secret API_KEY]");
    expect(out).not.toContain(VALUE);
  });
  it("of another session, or of none, don't have it; nor after the session is deleted", async () => {
    expect(await run("s2", show)).not.toContain("secret");
    expect(await run(undefined, show)).not.toContain("secret");
    await call("code:secret-forget", { project: id, session: "s1" });
    expect(await run("s1", show)).not.toContain(VALUE);
  });
});
