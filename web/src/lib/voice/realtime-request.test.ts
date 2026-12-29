import { describe, expect, it } from "vitest";

import { readRealtimeRequest, realtimeSession, REALTIME_MODEL, TRANSCRIBE_MODEL } from "./realtime-request";

const ok = { model: "ext:abc:gpt-5", sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" };

describe("realtime voice requests", () => {
  it("takes a WebRTC offer for one of the user's connections, with defaults", () => {
    expect(readRealtimeRequest(ok)).toEqual({ ...ok, voice: "marin", language: "auto", instructions: "", realtimeModel: REALTIME_MODEL, transcribeModel: TRANSCRIBE_MODEL });
    expect(readRealtimeRequest({ ...ok, realtimeModel: "", transcribeModel: "" })).toMatchObject({ realtimeModel: REALTIME_MODEL, transcribeModel: TRANSCRIBE_MODEL });
  });

  it("refuses our own models, anything that isn't an offer, unknown voices and oversized instructions", () => {
    expect(readRealtimeRequest({ ...ok, model: "qwen3.8-27b" })).toMatch(/connections' models/);
    expect(readRealtimeRequest({ ...ok, sdp: "hello" })).toMatch(/WebRTC offer/);
    expect(readRealtimeRequest({ ...ok, voice: "robot" })).toMatch(/voice must be/);
    expect(readRealtimeRequest({ ...ok, language: "en-US; DROP" })).toMatch(/language/);
    expect(readRealtimeRequest({ ...ok, instructions: "x".repeat(16_001) })).toMatch(/instructions/);
    expect(readRealtimeRequest(null)).toMatch(/JSON body/);
    // A model named in Settings goes into OpenAI's session as an id only.
    for (const bad of ["gpt realtime", 'gpt-x", "tools": [', "../v1/x", 42, "x".repeat(101)]) {
      expect(readRealtimeRequest({ ...ok, realtimeModel: bad })).toMatch(/realtimeModel/);
      expect(readRealtimeRequest({ ...ok, transcribeModel: bad })).toMatch(/transcribeModel/);
    }
  });

  it("uses the models named in Settings → Voice", () => {
    const r = readRealtimeRequest({ ...ok, realtimeModel: "gpt-realtime-2026-10-01", transcribeModel: "gpt-4o-transcribe" });
    if (typeof r === "string") throw new Error(r);
    expect(realtimeSession(r)).toMatchObject({ model: "gpt-realtime-2026-10-01", audio: { input: { transcription: { model: "gpt-4o-transcribe" } } } });
  });

  it("asks OpenAI for its realtime model, the voice, transcripts in the chosen language and semantic turn-taking", () => {
    const r = readRealtimeRequest({ ...ok, voice: "cedar", language: "de", instructions: "Be brief." });
    if (typeof r === "string") throw new Error(r);
    expect(realtimeSession(r)).toEqual({
      type: "realtime",
      model: REALTIME_MODEL,
      instructions: "Be brief.",
      audio: { input: { transcription: { model: "gpt-4o-mini-transcribe", language: "de" }, turn_detection: { type: "semantic_vad" } }, output: { voice: "cedar" } },
    });
  });

  it("names the sound for the native app's socket, which WebRTC settles by itself", () => {
    const r = readRealtimeRequest({ model: ok.model, socket: true });
    if (typeof r === "string") throw new Error(r);
    const format = { type: "audio/pcm", rate: 24_000 };
    expect([r.sdp, realtimeSession(r)]).toMatchObject([null, { audio: { input: { format }, output: { format, voice: "marin" } } }]);
    expect(readRealtimeRequest({ model: ok.model })).toMatch(/WebRTC offer/);
  });
});
