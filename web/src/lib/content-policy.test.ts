import { describe, expect, it } from "vitest";
import { applyPolicy, NO_EXPLICIT_INSTRUCTION, parsePolicy } from "./content-policy";

const chat = [{ role: "user", content: "hi" }];

describe("content policy", () => {
  it("is off unless set to no-explicit", () => {
    expect(parsePolicy(undefined)).toBe("none");
    expect(parsePolicy("")).toBe("none");
    expect(parsePolicy("something")).toBe("none");
    expect(parsePolicy(" no-explicit ")).toBe("no-explicit");
  });

  it("changes nothing when off", () => {
    expect(applyPolicy(chat, "none")).toBe(chat);
  });

  it("adds a system message when there is none", () => {
    expect(applyPolicy(chat, "no-explicit")).toEqual([{ role: "system", content: NO_EXPLICIT_INSTRUCTION }, ...chat]);
  });

  it("extends an existing system message instead of adding a second one", () => {
    const out = applyPolicy([{ role: "system", content: "Be brief." }, ...chat], "no-explicit");
    expect(out).toHaveLength(2);
    expect(out[0].content).toBe(`Be brief.\n\n${NO_EXPLICIT_INSTRUCTION}`);
  });

  it("extends a system message made of parts", () => {
    const out = applyPolicy([{ role: "system", content: [{ type: "text", text: "Be brief." }] }, ...chat], "no-explicit");
    expect(out).toHaveLength(2);
    expect(JSON.stringify(out[0].content)).toContain("non-graphic");
  });
});
