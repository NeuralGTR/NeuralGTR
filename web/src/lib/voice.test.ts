import { describe, expect, it } from "vitest";

import { createEndpointer, rms, sentences } from "./voice";

function run(levels: number[], step = 50) {
  const ep = createEndpointer({ silenceMs: 1000, minSpeechMs: 200 });
  return levels.map((l, i) => ep.push(l, i * step));
}

describe("createEndpointer", () => {
  it("ends the turn after speech and a pause", () => {
    const levels = [...Array(20).fill(0.005), ...Array(20).fill(0.2), ...Array(25).fill(0.005)];
    const events = run(levels);
    expect(events.indexOf("speech")).toBe(24); // 200 ms of loud audio
    expect(events.indexOf("end")).toBe(59); // 1000 ms after the last loud reading
    expect(events.filter(Boolean)).toEqual(["speech", "end"]);
  });

  it("ignores short clicks and silence", () => {
    const levels = [...Array(10).fill(0.005), 0.3, 0.3, ...Array(60).fill(0.005)];
    expect(run(levels).filter(Boolean)).toEqual([]);
  });

  it("keeps listening through short pauses", () => {
    const talk = Array(10).fill(0.2);
    const pause = Array(10).fill(0.005); // 500 ms
    expect(run([...talk, ...pause, ...talk, ...pause]).filter(Boolean)).toEqual(["speech"]);
  });

  it("adapts to a noisy room", () => {
    const noisy = Array(60).fill(0.03); // above minLevel, but constant background noise
    const ep = createEndpointer({ minSpeechMs: 200 });
    // Start with quiet readings so the noise estimate begins below the noise.
    const events = [...Array(5).fill(0.005), ...noisy].map((l, i) => ep.push(l, i * 50));
    expect(events.filter(Boolean)).toEqual(["speech"]);
    // A fresh endpointer that hears the noise first learns to ignore it.
    const ep2 = createEndpointer({ minSpeechMs: 200 });
    let t = 0;
    for (let i = 0; i < 200; i++) ep2.push(i % 2 ? 0.012 : 0.015, (t += 50));
    expect(ep2.speaking).toBe(false);
  });
});

describe("rms", () => {
  it("measures loudness", () => {
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array())).toBe(0);
  });
});

describe("sentences", () => {
  it("splits on sentence ends and joins short pieces", () => {
    expect(sentences("Hi. This is a longer sentence that stands on its own. And another one here, also long enough!")).toEqual([
      "Hi. This is a longer sentence that stands on its own.",
      "And another one here, also long enough!",
    ]);
    expect(sentences("No punctuation at all")).toEqual(["No punctuation at all"]);
    expect(sentences("")).toEqual([]);
  });
});
