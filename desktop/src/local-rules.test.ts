import { describe, expect, it } from "vitest";

import { llamaArgs, modelDownloadAllowed, modelIdFromName } from "./local-rules";
import { updateFeedUrl } from "./policy";

describe("local models", () => {
  it("downloads only .gguf files from Hugging Face over https", () => {
    expect(modelDownloadAllowed("https://huggingface.co/org/repo/resolve/main/m-Q4_K_M.gguf")).toBe(true);
    expect(modelDownloadAllowed("http://huggingface.co/org/repo/resolve/main/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://evil.com/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://huggingface.co.evil.com/m.gguf")).toBe(false);
    expect(modelDownloadAllowed("https://huggingface.co/org/repo/resolve/main/run.sh")).toBe(false);
    expect(modelDownloadAllowed("https://u:p@huggingface.co/a.gguf")).toBe(false);
  });
  it("makes short unique ids", () => {
    expect(modelIdFromName("Qwen3.5-9B-Q4_K_M.gguf", [])).toBe("qwen3.5-9b-q4-k-m");
    expect(modelIdFromName("a.gguf", ["a"])).toBe("a-2");
  });
  it("serves on loopback only", () => {
    const args = llamaArgs({ model: "/m.gguf", port: 1234, alias: "m", ctx: 8192 });
    expect(args[args.indexOf("--host") + 1]).toBe("127.0.0.1");
    expect(args).toContain("--jinja");
  });
});

describe("updates", () => {
  it("builds the per-platform https feed address", () => {
    expect(updateFeedUrl("https://u.example.com/desktop/", "darwin", "arm64", "0.2.0")).toBe("https://u.example.com/desktop/darwin-arm64/RELEASES.json?v=0.2.0");
    expect(updateFeedUrl("https://u.example.com/d", "win32", "x64", "1")).toBe("https://u.example.com/d/win32-x64");
    expect(updateFeedUrl("http://u.example.com/d", "darwin", "arm64", "1")).toBeNull();
    expect(updateFeedUrl(null, "darwin", "arm64", "1")).toBeNull();
    expect(updateFeedUrl("not a url", "darwin", "arm64", "1")).toBeNull();
  });
});
