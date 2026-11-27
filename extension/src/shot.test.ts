import { describe, expect, it } from "vitest";

import { MAX_SHOT_SIDE, shotClip } from "./shot";

describe("screenshot size", () => {
  it("takes a 2x screen's picture in page pixels, so a point read off it clicks where it should", () => {
    expect(shotClip({ width: 1280, height: 800, dpr: 2 })).toEqual({ clip: { x: 0, y: 0, width: 1280, height: 800, scale: 0.5 }, factor: 1 });
  });

  it("scales a viewport wider than the most a model takes down to it, and says by how much", () => {
    const { clip, factor } = shotClip({ width: MAX_SHOT_SIDE * 2, height: 1000, dpr: 1 });
    expect(clip.width * clip.scale).toBe(MAX_SHOT_SIDE);
    expect(factor).toBe(2);
  });

  it("treats a missing or broken devicePixelRatio as 1", () => {
    expect(shotClip({ width: 800, height: 600, dpr: 0 }).clip.scale).toBe(1);
    expect(shotClip({ width: 800, height: 600, dpr: Number.NaN }).clip.scale).toBe(1);
  });
});
