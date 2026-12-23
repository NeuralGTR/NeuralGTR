import { describe, expect, it } from "vitest";

import { parseSecrets } from "@/lib/connectors/secrets";

import { splitArgs } from "@/lib/agent/mcp-rows";

describe("MCP settings", () => {
  it("splits arguments, keeping quoted parts", () => {
    expect(splitArgs('-y server "my folder" a\\"b')).toEqual(["-y", "server", "my folder", 'a\\"b']);
    expect(splitArgs('"say \\"hi\\""')).toEqual(['say "hi"']);
  });

  it("reads env and header lines; a bare name keeps the saved value", () => {
    expect(parseSecrets("API_KEY=abc\nKEEP\n\n", false)).toEqual({ API_KEY: "abc", KEEP: null });
    expect(parseSecrets("Authorization: Bearer x=y\nX-Key=1", true)).toEqual({ Authorization: "Bearer x=y", "X-Key": "1" });
  });
});
