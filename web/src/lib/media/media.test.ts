import { describe, expect, it } from "vitest";

import { mediaCost, mediaFileName, mediaKinds, mediaPath, offerFor, pickConnection, videoSeconds } from "./media";

describe("media offers", () => {
  it("offers only what each provider's API has", () => {
    expect(mediaKinds([{ provider: { kind: "openai" } }])).toEqual(["image"]);
    expect(mediaKinds([{}, { provider: { kind: "anthropic" } }, { provider: { kind: "xai" } }])).toEqual(["image", "video"]);
    expect(mediaKinds([{ provider: { kind: "custom" } }])).toEqual([]);
  });

  it("prefers the chat's own connection when it makes this kind, else the first that does", () => {
    const conns = [
      { id: "a", kind: "openai" as const },
      { id: "b", kind: "gemini" as const },
    ];
    expect(pickConnection(conns, "image", "b")?.id).toBe("b");
    expect(pickConnection(conns, "video", "a")?.id).toBe("b");
    expect(pickConnection(conns, "image", null)?.id).toBe("a");
    expect(pickConnection([{ id: "c", kind: "deepseek" as const }], "image")).toBeNull();
  });

  it("holds a video to the cap and to the lengths the provider makes, priced per second", () => {
    expect(videoSeconds("xai", 30)).toBe(8);
    expect(videoSeconds("xai", "3")).toBe(3);
    expect(videoSeconds("xai", undefined)).toBe(6);
    expect([1, 5, 6, 7, 8].map((s) => videoSeconds("gemini", s))).toEqual([4, 4, 6, 6, 8]);
    expect(mediaCost(offerFor("gemini", "video")!, "video", 8)).toBe(0.8);
    expect(mediaCost(offerFor("openai", "image")!, "image")).toBe(0.053);
  });

  it("saves to the path asked for with the file's real extension, else under media/", () => {
    expect(mediaPath("assets/hero.jpg", "x", "image/png", "abcd")).toBe("assets/hero.png");
    expect(mediaPath("assets\\logo", "x", "image/webp", "abcd")).toBe("assets/logo.webp");
    expect(mediaPath(undefined, "A Red Fox, jumping over snow!", "video/mp4", "k3m9")).toBe("media/a-red-fox-jumping-over-k3m9.mp4");
    expect(mediaPath("", "???", "image/png", "zz11")).toBe("media/made-zz11.png");
  });

  it("names a saved file by the words of its line, with its real ending", () => {
    expect(mediaFileName("Made a picture: a red fox / at dusk!", "image", "data:image/jpeg;base64,AA")).toBe("a red fox  at dusk.jpg");
    expect(mediaFileName("画像を作成しました：赤いキツネ", "image", "data:image/webp;base64,AA")).toBe("赤いキツネ.webp");
    expect(mediaFileName("Made a video", "video", "data:video/mp4;base64,AA")).toBe("Made a video.mp4");
    expect(mediaFileName("", "image", "data:image/png;base64,AA")).toBe("made.png");
  });
});
