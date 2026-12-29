import { describe, expect, it } from "vitest";

import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";
import type { ManagedPolicy } from "@/lib/managed-policy";

import { codeView } from "./code-commands";

describe("Settings → Code for the native app", () => {
  it("offers only the permission modes the team's policy allows", () => {
    const policy = { modes: ["plan", "ask"] } as unknown as ManagedPolicy;
    expect(codeView({ ...DEFAULT_CODE_SETTINGS, defaultMode: "full-auto" }, policy)).toMatchObject({ modes: ["ask", "plan"], mode: "ask" });
    expect(codeView({ ...DEFAULT_CODE_SETTINGS, defaultMode: "full-auto" }, null)).toMatchObject({ mode: "full-auto" });
  });
});
