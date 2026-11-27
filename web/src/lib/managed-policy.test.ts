import { describe, expect, it } from "vitest";

import { allowedMode, modesFor, providerRefusal, readPolicy, toolOff } from "./managed-policy";

// As the desktop app hands it on (desktop/src/managed-policy.ts parsePolicy's output).
const policy = readPolicy({
  commands: { allow: ["npm test"], deny: ["git push *", "curl"] },
  modes: ["ask", "plan"],
  sandbox: "required",
  tools: { deny: ["browser_*", "delete_file", "web_search"] },
  rules: ["allow browser_screenshot"],
  providers: { allow: ["anthropic", "custom"], endpoints: ["https://llm.corp.example"] },
});

describe("managed policy in the web app", () => {
  it("no policy changes nothing", () => {
    expect(readPolicy(null)).toBeNull();
    expect(readPolicy("")).toBeNull();
    expect(toolOff(null, "run_command")).toBe(false);
    expect(allowedMode(null, "full-auto")).toBe("full-auto");
    expect(providerRefusal(null, { kind: "openai", baseUrl: "" })).toBeNull();
  });

  it("clamps a mode it doesn't allow and offers only the allowed ones", () => {
    expect(allowedMode(policy, "full-auto")).toBe("ask");
    expect(allowedMode(policy, "plan")).toBe("plan");
    expect(modesFor(policy).map((m) => m.id)).toEqual(["ask", "plan"]);
    expect(allowedMode(readPolicy({ ...JSON.parse(JSON.stringify(policy)), modes: ["plan", "auto-edit"] }), "full-auto")).toBe("plan");
  });

  it("turns tools off by their names, and a later rule opens one back up", () => {
    expect(toolOff(policy, "web_search")).toBe(true);
    expect(toolOff(policy, "browser_click")).toBe(true);
    expect(toolOff(policy, "browser_screenshot")).toBe(false);
    expect(toolOff(policy, "read_file")).toBe(false);
    // Command rules decide per call, so they never hide the tool.
    expect(toolOff(policy, "run_command")).toBe(false);
  });

  it.each([
    [{ kind: "anthropic", baseUrl: "https://api.anthropic.com" }, null],
    [{ kind: "openai", baseUrl: "https://api.openai.com/v1" }, /doesn't allow openai/],
    [{ kind: "custom", baseUrl: "https://llm.corp.example/v1" }, null],
    [{ kind: "custom", baseUrl: "http://127.0.0.1:8080/v1" }, /endpoint http:\/\/127\.0\.0\.1:8080/],
  ])("providers: %j", (c, want) => {
    const why = providerRefusal(policy, c);
    if (want === null) expect(why).toBeNull();
    else expect(why).toMatch(want);
  });

  it("a policy of the wrong shape fails closed", () => {
    const broken = readPolicy({ commands: "nope" });
    expect(broken?.error).toBeTruthy();
    expect(toolOff(broken, "read_file")).toBe(true);
    expect(providerRefusal(broken, { kind: "anthropic", baseUrl: "" })).toBeTruthy();
    expect(readPolicy("{bad json")?.error).toBeTruthy();
  });
});
