import { describe, expect, it } from "vitest";

import { readChunk, speedOf, speedRequest, type Measured } from "./local-speed";

const start: Measured = { sentAt: 1000, firstAt: null, endAt: 0, usage: null, timings: null };
const delta = (d: Record<string, string>) => JSON.stringify({ choices: [{ delta: d }] });

/** A stream as an engine sends it: each chunk with the time it came. */
function replay(chunks: [number, string][], endAt: number): Measured {
  return { ...chunks.reduce((m, [at, data]) => readChunk(m, data, at), start), endAt };
}

describe("the speed check", () => {
  it("never repeats a prompt, so no prompt cache answers it", () => {
    const a = JSON.stringify(speedRequest("m", "a"));
    expect(a).not.toBe(JSON.stringify(speedRequest("m", "b")));
    expect(speedRequest("m", "a")).toMatchObject({ model: "m", stream: true, cache_prompt: false, stream_options: { include_usage: true } });
  });

  it.each<[string, [number, string][], number, ReturnType<typeof speedOf>]>([
    [
      "llama-server's own timings win over the clock",
      [
        [3000, delta({ content: "Once" })],
        [9000, JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 128 }, timings: { prompt_per_second: 812.4, predicted_per_second: 41.6 } })],
      ],
      9000,
      { read: 812, write: 42 },
    ],
    [
      "without timings: reading until the first token, writing after it",
      [
        [3000, delta({ role: "assistant" } as never)],
        [3000, delta({ content: "Once" })],
        [5000, delta({ content: " upon" })],
        [7000, JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 129 } })],
        [7000, "[DONE]"],
      ],
      7000,
      { read: 500, write: 32 },
    ],
    ["thinking counts as writing", [[2000, delta({ reasoning_content: "Hmm" })], [4000, JSON.stringify({ usage: { prompt_tokens: 900, completion_tokens: 101 } })]], 4000, { read: 900, write: 50 }],
    ["an empty role chunk isn't the first token", [[2000, delta({ content: "" })], [6000, JSON.stringify({ usage: { prompt_tokens: 900, completion_tokens: 0 } })]], 6000, null],
    ["no usage and no timings: nothing to measure", [[2000, delta({ content: "a" })], [2500, "not json"]], 3000, null],
  ])("%s", (_name, chunks, endAt, want) => expect(speedOf(replay(chunks, endAt))).toEqual(want));
});
