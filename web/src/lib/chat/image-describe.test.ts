import { describe, expect, it } from "vitest";

import { messageContent } from "./attachments";
import { imageDescriber, screenModel } from "./image-describe";

const served = [
  { id: "qwen3.6-35b-a3b", vision: false },
  { id: "gemma-4-26b-a4b", vision: true },
  { id: "qwen3.8-27b", vision: true },
  { id: "ext:abc:gpt-x", vision: false, provider: { id: "abc", kind: "openai" as const, label: "OpenAI" } },
];

describe("imageDescriber", () => {
  it("picks our strongest vision model for one of our models that can't see", () => {
    expect(imageDescriber(served, "qwen3.6-35b-a3b")?.id).toBe("qwen3.8-27b");
  });

  it("is not needed for a model that sees, and never used for the user's own provider", () => {
    expect(imageDescriber(served, "gemma-4-26b-a4b")).toBeNull();
    expect(imageDescriber(served, "ext:abc:gpt-x")).toBeNull();
    expect(imageDescriber([{ id: "a", vision: false }], "a")).toBeNull();
  });
});

describe("screenModel", () => {
  it("is the chosen model when it sees, else our vision model, and never another provider", () => {
    expect(screenModel(served, "gemma-4-26b-a4b")?.id).toBe("gemma-4-26b-a4b");
    expect(screenModel(served, "qwen3.6-35b-a3b")?.id).toBe("qwen3.8-27b");
    expect(screenModel(served, "ext:abc:gpt-x")).toBeNull();
  });
});

describe("messageContent", () => {
  const image = { id: "i", name: "shot.png", size: 1, kind: "image" as const, text: "", truncated: false, dataUrl: "data:image/jpeg;base64,AA" };

  it("sends the picture to a model that sees", () => {
    const out = messageContent({ content: "what is this?", attachments: [image] });
    expect(Array.isArray(out) && out[0]).toEqual({ type: "image_url", image_url: { url: image.dataUrl } });
  });

  it("sends the description instead to a model that can't see", () => {
    const out = messageContent({ content: "what is this?", attachments: [{ ...image, description: "A login form.", describedBy: "Qwen3.8 27B" }] }, { vision: false });
    expect(typeof out).toBe("string");
    expect(out).toContain('<image name="shot.png" described_by="Qwen3.8 27B">\nA login form.\n</image>');
    expect(out).toContain("what is this?");
    expect(out).not.toContain("data:image");
  });
});
