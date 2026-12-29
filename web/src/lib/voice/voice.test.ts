import { describe, expect, it } from "vitest";

import {
  createEchoGate,
  createEndpointer,
  createSentenceStream,
  isNonSpeech,
  languageCode,
  looksEnglish,
  looksUnfinished,
  rms,
  sentences,
  speechText,
  whisperPrompt,
} from "./voice";

function run(levels: number[], step = 50, options = {}) {
  const ep = createEndpointer({ silenceMs: 1000, pauseMs: 300, minSpeechMs: 200, ...options });
  return levels.map((l, i) => ep.push(l, i * step));
}

const quiet = (n: number) => Array(n).fill(0.005);
const loud = (n: number) => Array(n).fill(0.2);

describe("createEndpointer", () => {
  it("with a VAD probability, loud noise that isn't speech never starts a turn", () => {
    const ep = createEndpointer({ minSpeechMs: 150 });
    const events: string[] = [];
    // A second of loud clatter the VAD scores as non-speech, then speech, then quiet.
    for (let t = 0; t < 1000; t += 32) expect(ep.push(0.3, t, 0.05)).toBeNull();
    for (let t = 1000; t < 2000; t += 32) {
      const e = ep.push(0.05, t, 0.9);
      if (e) events.push(e);
    }
    for (let t = 2000; t < 3200; t += 32) {
      const e = ep.push(0.3, t, 0.1); // loud noise again, not a voice: the turn still ends
      if (e) events.push(e);
    }
    expect(events).toEqual(["speech", "pause", "end"]);
  });
  it("with a VAD probability, keeps speech going down to the lower threshold", () => {
    const ep = createEndpointer({ minSpeechMs: 64, pauseMs: 300 });
    expect(ep.push(0, 0, 0.4)).toBeNull(); // below 0.5: not a start
    ep.push(0, 32, 0.8);
    expect(ep.push(0, 96, 0.8)).toBe("speech");
    // 0.4 is above 0.35: still talking, no pause.
    for (let t = 128; t < 1000; t += 32) expect(ep.push(0, t, 0.4)).toBeNull();
  });
  it("reports speech, a pause, then the end of the turn", () => {
    const events = run([...quiet(20), ...loud(20), ...quiet(25)]);
    expect(events.indexOf("speech")).toBe(24); // 200 ms of loud audio
    expect(events.indexOf("pause")).toBe(45); // 300 ms after the last loud reading
    expect(events.indexOf("end")).toBe(59); // 1000 ms after the last loud reading
    expect(events.filter(Boolean)).toEqual(["speech", "pause", "end"]);
  });

  it("ignores short clicks and silence", () => {
    expect(run([...quiet(10), 0.3, 0.3, ...quiet(60)]).filter(Boolean)).toEqual([]);
  });

  it("keeps listening through short pauses and says when talking resumes", () => {
    const pause = quiet(10); // 500 ms
    expect(run([...loud(10), ...pause, ...loud(10), ...pause]).filter(Boolean)).toEqual(["speech", "pause", "resume", "pause"]);
  });

  it("adapts to a noisy room", () => {
    const noisy = Array(60).fill(0.03); // above minLevel, but constant background noise
    const ep = createEndpointer({ minSpeechMs: 200 });
    // Start with quiet readings so the noise estimate begins below the noise.
    const events = [...quiet(5), ...noisy].map((l, i) => ep.push(l, i * 50));
    expect(events.filter(Boolean)[0]).toBe("speech");
    // A fresh endpointer that hears the noise first learns to ignore it.
    const ep2 = createEndpointer({ minSpeechMs: 200 });
    let t = 0;
    for (let i = 0; i < 200; i++) ep2.push(i % 2 ? 0.012 : 0.015, (t += 50));
    expect(ep2.speaking).toBe(false);
  });

  it("can be reopened while the transcript is checked, then closed at a deadline", () => {
    const ep = createEndpointer({ silenceMs: 500, pauseMs: 200, minSpeechMs: 100 });
    let t = 0;
    const push = (levels: number[]) => levels.map((l) => ep.push(l, (t += 50))).filter(Boolean);
    expect(push([...loud(4), ...quiet(12)])).toEqual(["speech", "pause", "end"]);
    ep.reopen();
    expect(push(quiet(40))).toEqual([]); // open until closeAt
    ep.closeAt(t + 300);
    expect(push(quiet(10))).toEqual(["end"]);
    ep.reopen();
    expect(push(loud(4))).toEqual(["resume"]); // talking again continues the turn
    expect(push(quiet(12))).toEqual(["pause", "end"]);
  });

  it("starts in speech when the user cut into the reply", () => {
    const ep = createEndpointer({ silenceMs: 500, pauseMs: 200 });
    ep.startSpeech(0);
    expect(ep.speaking).toBe(true);
    expect([50, 100, 150, 200, 250, 300, 350, 400, 450, 500].map((t) => ep.push(0, t)).filter(Boolean)).toEqual(["pause", "end"]);
  });
});

describe("createEchoGate", () => {
  it("learns the echo of the reply and passes the user's voice through", () => {
    const gate = createEchoGate();
    // Only the reply plays: the mic hears a fifth of it.
    let last = 1;
    for (let i = 0; i < 100; i++) last = gate.push(0.2 * (0.1 + (i % 5) * 0.02), 0.1 + (i % 5) * 0.02);
    expect(gate.coupling).toBeLessThan(0.25);
    expect(last).toBeLessThan(0.01);
    // The user talks over it.
    expect(gate.push(0.2, 0.12)).toBeGreaterThan(0.1);
    // Nothing plays: the mic passes as is.
    expect(gate.push(0.05, 0)).toBeCloseTo(0.05);
  });
});

describe("rms", () => {
  it("measures loudness", () => {
    expect(rms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5);
    expect(rms(new Float32Array())).toBe(0);
  });
});

describe("createSentenceStream", () => {
  it("gives each sentence as soon as it is complete", () => {
    const s = createSentenceStream({ firstChars: 5, minChars: 20 });
    expect(s.push("Sure thing")).toEqual([]);
    expect(s.push(". Here is how it works")).toEqual(["Sure thing."]);
    expect(s.push(" in practice, step by step. And")).toEqual(["Here is how it works in practice, step by step."]);
    expect(s.flush()).toEqual(["And"]);
  });

  it("joins short sentences after the first", () => {
    const s = createSentenceStream({ firstChars: 3, minChars: 30 });
    expect(s.push("Hi there. Yes. No. Maybe so, who knows really. ")).toEqual(["Hi there.", "Yes. No. Maybe so, who knows really."]);
  });

  it("doesn't cut list numbers, abbreviations, decimals or code", () => {
    const s = createSentenceStream({ firstChars: 1, minChars: 1 });
    const text = "Steps:\n1. Add 2.5 cups, e.g. flour. Mix.\n```js\nlet a = 1. b;\n```\nDone. ";
    expect([...s.push(text), ...s.flush()]).toEqual(["Steps:", "Add 2.5 cups, e.g. flour.", "Mix.", "(code block)", "Done."]);
  });

  it("strips markdown", () => {
    expect(sentences("**Bold** and [a link](https://x.y) here, long enough to stand alone.")).toEqual(["Bold and a link here, long enough to stand alone."]);
    expect(sentences("No punctuation at all")).toEqual(["No punctuation at all"]);
    expect(sentences("")).toEqual([]);
  });
});

describe("whisperPrompt", () => {
  it("is the end of the chat as plain text", () => {
    const messages = [
      { role: "system", content: "ignored" },
      { role: "user", content: "Does **NeuralGTR** use Kokoro?" },
      { role: "assistant", content: "Yes, `Kokoro` speaks." },
    ];
    expect(whisperPrompt(messages)).toBe("Does NeuralGTR use Kokoro? Yes, Kokoro speaks.");
    const long = whisperPrompt([{ role: "user", content: "word ".repeat(400) }], 100);
    expect(long.length).toBeLessThanOrEqual(100);
    expect(long.startsWith("word")).toBe(true);
  });
});

describe("looksUnfinished", () => {
  it("spots a thought cut off mid-sentence", () => {
    expect(looksUnfinished("I want to go to the store and")).toBe(true);
    expect(looksUnfinished("So, the thing is,")).toBe(true);
    expect(looksUnfinished("Ich möchte wissen, ob und")).toBe(true);
    expect(looksUnfinished("What's the weather in Berlin?")).toBe(false);
    expect(looksUnfinished("Tell me a story.")).toBe(false);
    expect(looksUnfinished("")).toBe(false);
  });
});

describe("Whisper output", () => {
  it("drops what isn't speech", () => {
    expect(isNonSpeech("[BLANK_AUDIO]")).toBe(true);
    expect(isNonSpeech("(music)")).toBe(true);
    expect(isNonSpeech(" .")).toBe(true);
    expect(isNonSpeech("Hello.")).toBe(false);
    expect(
      speechText([
        { text: " Hello there.", no_speech_prob: 0.01, avg_logprob: -0.2 },
        { text: " Thanks for watching!", no_speech_prob: 0.4, avg_logprob: -0.5 },
        { text: " mumble", no_speech_prob: 0.9, avg_logprob: -1.4 },
        { text: " [BLANK_AUDIO]" },
      ]),
    ).toBe("Hello there.");
    // A real "thank you" with no doubt about speech stays.
    expect(speechText([{ text: " Thank you.", no_speech_prob: 0.01, avg_logprob: -0.1 }])).toBe("Thank you.");
  });

  it("maps language names to codes", () => {
    expect(languageCode("turkish")).toBe("tr");
    expect(languageCode("English")).toBe("en");
    expect(languageCode("de")).toBe("de");
    expect(languageCode("klingon")).toBeUndefined();
    expect(languageCode(undefined)).toBeUndefined();
  });
});

describe("looksEnglish", () => {
  it("tells English from other languages, and takes a few words for English", () => {
    for (const t of ["The tide is high at noon.", "Hello there.", "42", "", "Try the café on Rue de la Paix, it is the best of them."]) expect(looksEnglish(t), t).toBe(true);
    for (const t of ["Die Flut ist mittags am höchsten.", "La marée est haute à midi.", "La marea es alta a mediodía.", "A maré é alta ao meio-dia em Lisboa.", "正午に満潮になります。", "中午涨潮。", "Прилив в полдень."]) expect(looksEnglish(t), t).toBe(false);
  });
});
