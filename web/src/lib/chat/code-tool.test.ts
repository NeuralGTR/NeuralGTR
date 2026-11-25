import { describe, expect, it } from "vitest";

import { toolArguments, toolCallCode } from "./code-tool";

describe("toolArguments", () => {
  it("keeps valid JSON as is", () => {
    expect(toolArguments("run_python", '{"code":"print(1)"}')).toBe('{"code":"print(1)"}');
  });

  it("re-encodes arguments cut off mid-call", () => {
    const broken = '{"code":"print(\'a\')\\nprint(\'a\')\\nprint';
    const fixed = toolArguments("run_python", broken);
    expect(() => JSON.parse(fixed)).not.toThrow();
    expect(JSON.parse(fixed)).toEqual({ code: toolCallCode(broken) });
    expect(toolArguments("other_tool", "{oops")).toBe("{}");
  });
});
