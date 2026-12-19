import { describe, expect, it } from "vitest";

import { cloudSessionsOn, httpsRemote, startArgs, toolArgs } from "./cloud-rules";

// What the window and the agent host may ask of a cloud session (docs/product/cloud-coding.md#sessions-on-the-cloud-computer).

const COMMIT = "a".repeat(40);

describe("cloud sessions' rules", () => {
  it.each([
    ["https://github.com/owner/repo", "https://github.com/owner/repo"],
    ["https://github.com/owner/repo.git", "https://github.com/owner/repo"],
    ["https://GitHub.com/owner/repo/", "https://github.com/owner/repo"],
    ["git@github.com:owner/repo.git", "https://github.com/owner/repo"],
    ["ssh://git@gitlab.com/group/sub/repo.git", "https://gitlab.com/group/sub/repo"],
    ["  https://codeberg.org/o/r\n", "https://codeberg.org/o/r"],
    // Credentials, other schemes and anything that isn't a plain public address are never turned into one.
    ["https://user:token@github.com/owner/repo", null],
    ["https://token@github.com/owner/repo", null],
    ["http://github.com/owner/repo", null],
    ["https://github.com:8443/owner/repo", null],
    ["https://github.com/owner/repo?x=1", null],
    ["https://github.com/owner", null],
    ["https://localhost/owner/repo", null],
    ["file:///home/me/repo", null],
    ["/home/me/repo", null],
    ["ssh://git:pw@github.com/o/r", null],
    ["ext::sh -c touch% /tmp/x", null],
  ])("reads the remote %j as %j", (raw, want) => {
    expect(httpsRemote(raw)).toBe(want);
  });

  it.each<[string, Record<string, unknown>, boolean]>([
    ["a good start", { session: "s1", repo: "https://github.com/o/r", commit: COMMIT }, true],
    ["a short commit", { session: "s1", repo: "https://github.com/o/r", commit: "abc1234" }, false],
    ["a commit that isn't hex", { session: "s1", repo: "https://github.com/o/r", commit: "g".repeat(40) }, false],
    ["a private-looking address", { session: "s1", repo: "https://me:pw@github.com/o/r", commit: COMMIT }, false],
    ["a session id with a path in it", { session: "../s1", repo: "https://github.com/o/r", commit: COMMIT }, false],
    ["no session", { repo: "https://github.com/o/r", commit: COMMIT }, false],
  ])("takes %s: %s", (_why, a, ok) => {
    expect(startArgs(a) !== null).toBe(ok);
  });

  it.each<[Record<string, unknown>, boolean]>([
    [{ session: "s1", name: "read_file", args: { path: "a" } }, true],
    [{ session: "s1", name: "read_file" }, true],
    [{ session: "s1", name: "x".repeat(81) }, false],
    [{ session: 5, name: "read_file" }, false],
    [{ session: "s1" }, false],
  ])("checks the host's tool call %j", (a, ok) => {
    expect(toolArgs(a) !== null).toBe(ok);
  });

  it("is off unless the setting is exactly on", () => {
    expect(cloudSessionsOn({})).toBe(false);
    expect(cloudSessionsOn({ NEURALGTR_CLOUD_SESSIONS: "1" })).toBe(false);
    expect(cloudSessionsOn({ NEURALGTR_CLOUD_SESSIONS: "on" })).toBe(true);
  });
});
