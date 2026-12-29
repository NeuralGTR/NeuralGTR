import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only the network is replaced: answers per URL stand in for the organization's server. Parsing, merging and the
// kept copy are the real code. The guard itself is tested in net-guard.test.ts.
const answers = new Map<string, { body?: string; etag?: string; fail?: string }>();
const seen: { url: string; etag?: string; publicOnly?: boolean }[] = [];
vi.mock("./net-guard.js", async (orig) => {
  const real = await orig<typeof import("./net-guard.js")>();
  return {
    ...real,
    guardedGet: async (url: string, o: { etag?: string; publicOnly?: boolean }) => {
      seen.push({ url, etag: o.etag, publicOnly: o.publicOnly });
      const a = answers.get(url);
      if (!a || a.fail) throw new real.NetError(a?.fail ?? "answered 404.");
      if (o.etag && a.etag === o.etag) return { notModified: true };
      return { notModified: false, body: Buffer.from(a.body ?? ""), etag: a.etag, url };
    },
  };
});

const { combinePolicies, parsePolicy, parsePolicyFile, policyDecision, policyRefusal, readRemoteCopy, refreshRemoteCopy, remoteCopyPaths } = await import("./managed-policy");

const URL0 = "https://example.com/.well-known/neuralgtr/managed-policy.json";
const savedHome = process.env.HOME;

beforeEach(() => {
  answers.clear();
  seen.length = 0;
  process.env.HOME = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-policy-")));
});
afterEach(() => {
  process.env.HOME = savedHome;
});

describe("team settings from a URL", () => {
  it.each([
    [{ organization: "Example.com" }, URL0],
    [{ url: "https://policy.corp.example/team.json" }, "https://policy.corp.example/team.json"],
    [{ commands: { deny: ["git push"] } }, null],
  ])("the file %j names %s", (file, want) => {
    expect(parsePolicyFile(JSON.stringify(file)).source).toBe(want);
  });

  it.each([
    [{ organization: "example.com", url: "https://x.example/p.json" }, "not both"],
    [{ organization: "https://example.com" }, "domain"],
    [{ organization: "localhost" }, "domain"],
    [{ url: "http://policy.corp.example/p.json" }, "https://"],
    [{ url: "https://u:p@policy.corp.example/p.json" }, "https://"],
    [{ url: 5 }, "https://"],
  ])("refuses the file %j", (file, why) => {
    expect(() => parsePolicyFile(JSON.stringify(file))).toThrow(why);
  });

  it("a fetched policy can't name another URL", () => {
    expect(() => parsePolicy(JSON.stringify({ url: "https://elsewhere.example/p.json" }))).toThrow('Unknown setting "url"');
  });

  it("merges so the file's rules decide last and only what both allow is allowed", () => {
    const local = parsePolicy(JSON.stringify({ commands: { deny: ["git push *"] }, modes: ["ask", "plan"], providers: { allow: ["anthropic", "custom"] } }));
    const remote = parsePolicy(
      JSON.stringify({ rules: ["allow command(git push origin main)", "deny mcp__*"], modes: ["plan", "full-auto"], sandbox: "required", providers: { allow: ["custom", "openai"] } }),
    );
    const p = combinePolicies(local, remote);
    expect(p).toMatchObject({ modes: ["plan"], sandbox: "required", providers: { allow: ["custom"], endpoints: null } });
    // The file's deny comes after the fetched allow, so it still refuses.
    expect(policyDecision(p, "run_command", { command: "git push origin main" })?.effect).toBe("deny");
    expect(policyRefusal(p, "mcp__github__create_issue", {})).toContain("turns off");
    expect(combinePolicies(local, parsePolicy(JSON.stringify({ modes: ["full-auto"] }))).modes).toEqual(["plan"]);
  });

  it("keeps a good copy, sends its etag next time, and keeps it when the server is down or answers garbage", async () => {
    answers.set(URL0, { body: JSON.stringify({ commands: { deny: ["curl *"] } }), etag: '"v1"' });
    await refreshRemoteCopy(URL0);
    expect(seen[0]).toMatchObject({ url: URL0, publicOnly: false });
    expect(readRemoteCopy(URL0)?.policy.commands.deny).toEqual(["curl *"]);

    await refreshRemoteCopy(URL0);
    expect(seen[1].etag).toBe('"v1"');

    answers.set(URL0, { fail: "Couldn't reach example.com: offline" });
    await refreshRemoteCopy(URL0);
    const kept = readRemoteCopy(URL0);
    expect(kept?.policy.commands.deny).toEqual(["curl *"]);
    expect(kept?.copy.note).toContain("offline");

    answers.set(URL0, { body: '{"commands": {"deny": "not a list"}}', etag: '"v2"' });
    await refreshRemoteCopy(URL0);
    expect(readRemoteCopy(URL0)?.policy.commands.deny).toEqual(["curl *"]);

    answers.set(URL0, { body: JSON.stringify({ tools: { deny: ["browser_*"] } }), etag: '"v3"' });
    await refreshRemoteCopy(URL0);
    expect(readRemoteCopy(URL0)?.policy).toMatchObject({ commands: { deny: [] }, tools: { deny: ["browser_*"] } });
    expect(readRemoteCopy(URL0)?.copy.note).toBeUndefined();
  });

  it("doesn't use a copy of another address, or one that was edited into something invalid", async () => {
    answers.set(URL0, { body: JSON.stringify({ commands: { deny: ["curl *"] } }) });
    await refreshRemoteCopy(URL0);
    expect(readRemoteCopy("https://other.example/p.json")).toBeNull();
    const file = remoteCopyPaths().find((f) => f.startsWith(process.env.HOME!))!;
    const copy = JSON.parse(readFileSync(file, "utf8")) as { text: string };
    writeFileSync(file, JSON.stringify({ ...copy, text: '{"commands":{"allow":["*"]}}' }));
    expect(readRemoteCopy(URL0)).toBeNull();
  });
});
