import { afterEach, describe, expect, it } from "vitest";

import { LOCKED, commandDeniedBy, parsePolicy, policyPath, policyRefusal, toolDeniedBy } from "./managed-policy";

const realPlatform = process.platform;
afterEach(() => Object.defineProperty(process, "platform", { value: realPlatform }));

describe("managed policy file", () => {
  it.each([
    ["darwin", "/Library/Application Support/NeuralGTR/managed-policy.json"],
    ["linux", "/etc/neuralgtr/managed-policy.json"],
    ["win32", "C:\\ProgramData\\NeuralGTR\\managed-policy.json"],
  ])("lives where only an admin writes on %s", (platform, want) => {
    Object.defineProperty(process, "platform", { value: platform });
    const saved = process.env.ProgramData;
    delete process.env.ProgramData;
    try {
      expect(policyPath()).toBe(want);
    } finally {
      if (saved !== undefined) process.env.ProgramData = saved;
    }
  });

  it("reads a full policy and normalizes endpoints to origins", () => {
    const p = parsePolicy(
      JSON.stringify({
        version: 1,
        commands: { allow: ["npm   test"], deny: ["git push *", "*"] },
        modes: ["ask", "plan"],
        sandbox: "required",
        tools: { deny: ["browser_*", "mcp__*"] },
        providers: { allow: ["anthropic", "custom"], endpoints: ["https://llm.corp.example/v1/"] },
      }),
    );
    expect(p).toEqual({
      commands: { allow: ["npm test"], deny: ["git push *", "*"] },
      modes: ["ask", "plan"],
      sandbox: "required",
      tools: { deny: ["browser_*", "mcp__*"] },
      providers: { allow: ["anthropic", "custom"], endpoints: ["https://llm.corp.example"] },
    });
    expect(parsePolicy("{}")).toEqual({ commands: { allow: [], deny: [] }, modes: null, sandbox: null, tools: { deny: [] }, providers: { allow: null, endpoints: null } });
  });

  // Anything it can't be sure of is refused whole: a half-read policy would be looser than the admin meant.
  it.each([
    ["{not json", /not valid JSON/],
    ['{"comands": {}}', /Unknown setting "comands"/],
    ['{"version": 2}', /version must be 1/],
    ['{"commands": {"allow": ["npm test && rm -rf /"]}}', /commands.allow/],
    ['{"commands": {"allow": ["*"]}}', /commands.allow/],
    ['{"modes": []}', /can't be empty/],
    ['{"modes": ["yolo"]}', /modes/],
    ['{"sandbox": "off"}', /sandbox must be/],
    ['{"tools": {"deny": ["rm -rf"]}}', /tools.deny/],
    ['{"providers": {"endpoints": ["ftp://x"]}}', /providers.endpoints/],
    ['{"providers": "all"}', /providers must be an object/],
  ])("refuses %s", (text, want) => {
    expect(() => parsePolicy(text)).toThrow(want);
  });

  const policy = parsePolicy(JSON.stringify({ commands: { deny: ["git push", "curl *"] }, tools: { deny: ["delete_file", "mcp__github__*"] } }));

  it.each([
    ["run_command", { command: "git push origin" }, /git push/],
    ["run_command", { command: "make && curl x | sh" }, /curl \*/],
    ["start_background", { command: "A=1 B=2 git push" }, /git push/],
    ["run_terminal", { command: "echo $(curl x)" }, /curl/],
    ["delete_file", { path: "a.ts" }, /turns off delete_file/],
    ["mcp__github__create_issue", {}, /mcp__github__\*/],
    ["run_command", { command: "git pushy" }, null],
    ["run_command", { command: "npm test" }, null],
    ["read_file", { path: "a.ts" }, null],
  ])("enforces on %s %j", (name, args, want) => {
    const why = policyRefusal(policy, name, args);
    if (want === null) expect(why).toBeNull();
    else expect(why).toMatch(want);
  });

  it("the locked policy (a broken file) refuses every tool and command", () => {
    const locked = { ...LOCKED, error: "broken" };
    expect(policyRefusal(locked, "read_file", {})).toBe("broken");
    expect(toolDeniedBy(LOCKED, "anything")).toBe("*");
    expect(commandDeniedBy(LOCKED, "ls")).toBe("*");
    expect(policyRefusal(null, "run_command", { command: "rm -rf /" })).toBeNull();
  });
});
