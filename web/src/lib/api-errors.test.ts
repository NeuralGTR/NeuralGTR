import { describe, expect, it } from "vitest";
import { errorText } from "./api-errors";

describe("errorText", () => {
  it("keeps plain strings", () => {
    expect(errorText("Model server unreachable")).toBe("Model server unreachable");
  });

  it("reads OpenAI-style error objects", () => {
    expect(errorText({ code: 400, message: "context too long", type: "invalid_request_error" })).toBe("context too long");
  });

  it("reads a JSON body passed on as text", () => {
    expect(errorText('{"error":{"code":500,"message":"bad thing"}}')).toBe("bad thing");
  });

  it("falls back for empty or unknown errors", () => {
    expect(errorText(undefined, "Request failed")).toBe("Request failed");
    expect(errorText({ code: 1 }, "Request failed")).toBe("Request failed");
  });

  it("explains llama.cpp running out of GPU memory", () => {
    expect(errorText({ message: "decode() failed: failed to process speculative batch" })).toMatch(/ran out of GPU memory/);
  });
});
