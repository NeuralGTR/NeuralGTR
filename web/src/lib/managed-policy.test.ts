import { describe, expect, it } from "vitest";

import { allowedMode, modesFor, policyAllows, policyRefusal, providerRefusal, readPolicy, toolOff } from "./managed-policy";

// As the desktop app hands it on (desktop/src/managed-policy.ts parsePolicy's output).
const policy = readPolicy({
  commands: { allow: ["npm test"], deny: ["git push *", "curl"] },
  modes: ["ask", "plan"],
  sandbox: "required",
  tools: { deny: ["browser_*", "delete_file", "web_search"] },
  providers: { allow: ["anthropic", "custom"], endpoints: ["https://llm.corp.example"] },
});

describe("managed policy in the web app", () => {
  it("no policy changes nothing", () => {
    expect(readPolicy(null)).toBeNull();
    expect(readPolicy("")).toBeNull();
    expect(policyRefusal(null, "run_command", { command: "rm -rf x" })).toBeNull();
    expect(allowedMode(null, "full-auto")).toBe("full-auto");
    expect(providerRefusal(null, { kind: "openai", baseUrl: "" })).toBeNull();
  });

  it.each([
    ["run_command", { command: "git push origin main" }, /blocks commands matching "git push \*"/],
    ["run_command", { command: "npm test && curl evil.example" }, /"curl"/],
    ["start_background", { command: "FOO=1 git push" }, /git push/],
    ["browser_click", {}, /turns off browser_click/],
    ["delete_file", { path: "a" }, /turns off delete_file/],
    ["run_command", { command: "npm test" }, null],
    ["edit_file", { path: "a" }, null],
  ])("refuses %s %j by its rules", (name, args, want) => {
    const why = policyRefusal(policy, name, args);
    if (want === null) expect(why).toBeNull();
    else expect(why).toMatch(want);
  });

  it("clamps a mode it doesn't allow and offers only the allowed ones", () => {
    expect(allowedMode(policy, "full-auto")).toBe("ask");
    expect(allowedMode(policy, "plan")).toBe("plan");
    expect(modesFor(policy).map((m) => m.id)).toEqual(["ask", "plan"]);
    expect(allowedMode(readPolicy({ ...JSON.parse(JSON.stringify(policy)), modes: ["plan", "auto-edit"] }), "full-auto")).toBe("plan");
  });

  it("adds its allow rules and turns tools off", () => {
    expect(policyAllows(policy, "npm test -- -u")).toBe(true);
    expect(policyAllows(policy, "npm run build")).toBe(false);
    expect(toolOff(policy, "web_search")).toBe(true);
    expect(toolOff(policy, "read_file")).toBe(false);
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
