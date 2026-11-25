import { describe, expect, it } from "vitest";

import { answersChoices, answerText, onChoice, parseChoices, sendChoice } from "./choices";

describe("parseChoices", () => {
  it("reads strings and labelled options", () => {
    const p = parseChoices('{"question":"Which?","options":["A",{"label":"B","description":"the second"}]}');
    expect(p).toEqual({
      ok: true,
      value: { question: "Which?", options: [{ label: "A" }, { label: "B", description: "the second" }], multi: false, other: true },
    });
  });

  it("takes multi and other", () => {
    const p = parseChoices('{"question":"Pick","options":["x","y"],"multi":true,"other":false}');
    expect(p.ok && p.value.multi).toBe(true);
    expect(p.ok && p.value.other).toBe(false);
  });

  it("drops duplicates and blanks and caps the list", () => {
    const opts = JSON.stringify(["a", "A", "", ...Array.from({ length: 20 }, (_, i) => `o${i}`)]);
    const p = parseChoices(`{"question":"q","options":${opts}}`);
    expect(p.ok && p.value.options.length).toBe(12);
    expect(p.ok && p.value.options[0].label).toBe("a");
    expect(p.ok && p.value.options[1].label).toBe("o0");
  });

  it("rejects broken JSON and fewer than two options", () => {
    expect(parseChoices("{").ok).toBe(false);
    expect(parseChoices('{"question":"q","options":["only"]}').ok).toBe(false);
    expect(parseChoices('["a","b"]').ok).toBe(false);
  });
});

describe("answerText", () => {
  it("joins picks into one line", () => {
    expect(answerText(["Paris"])).toBe("Paris");
    expect(answerText(["Paris", "Rome"])).toBe("Paris and Rome");
    expect(answerText(["a", "b"], "c")).toBe("a, b and c");
    expect(answerText([], "  my own ")).toBe("my own");
  });
});

describe("sendChoice", () => {
  it("hands trimmed answers to the listener until it unsubscribes", () => {
    const got: string[] = [];
    const off = onChoice((t) => got.push(t));
    sendChoice(" Rome ");
    sendChoice("   ");
    off();
    sendChoice("Paris");
    expect(got).toEqual(["Rome"]);
  });
});

describe("answersChoices", () => {
  const reply = 'Sure.\n\n```choices\n{"question":"Which trip?","options":["Paris","Rome",{"label":"New York"}],"multi":true}\n```';
  it("knows a pick from the last reply's question", () => {
    expect(answersChoices("Rome", reply)).toBe(true);
    expect(answersChoices(" new york ", reply)).toBe(true);
    expect(answersChoices("Paris and Rome", reply)).toBe(true);
    expect(answersChoices("Paris, Rome and New York", reply)).toBe(true);
  });
  it("leaves other messages to the search planner", () => {
    expect(answersChoices("Rome weather next week", reply)).toBe(false);
    expect(answersChoices("Paris and Berlin", reply)).toBe(false);
    expect(answersChoices("Rome", "No question here.")).toBe(false);
  });
});
