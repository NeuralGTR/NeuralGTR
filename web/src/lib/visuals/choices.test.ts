import { describe, expect, it } from "vitest";

import { answersChoices, answerText, onChoice, parseChoices, quizQuestionAsChoices, sendChoice } from "./choices";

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

describe("quizQuestionAsChoices", () => {
  // As Gemma 4 wrote it when asked to help pick where to start (probe 2026-11-26).
  const asked =
    'To tailor it:\n\n```quiz\n{"title": "Where should we start?", "questions": [{"question": "How much experience do you have?", "options": ["None at all", "I can boil water", "I can follow a recipe"], "answer": 0, "explanation": "This sets the level."}], "multi": false}\n```';

  it("turns a one-question quiz with multi into the choices question it meant", () => {
    const out = quizQuestionAsChoices(asked);
    expect(out).not.toContain("```quiz");
    const body = out.match(/```choices\n([\s\S]*?)\n```/)![1];
    const parsed = parseChoices(body);
    expect(parsed.ok && parsed.value).toMatchObject({ question: "How much experience do you have?", multi: false, options: [{ label: "None at all" }, { label: "I can boil water" }, { label: "I can follow a recipe" }] });
    expect(out.startsWith("To tailor it:")).toBe(true);
  });

  it("leaves real quizzes alone", () => {
    const quiz = '```quiz\n{"questions": [{"question": "Red planet?", "options": ["Mars", "Venus"], "answer": 0}]}\n```';
    expect(quizQuestionAsChoices(quiz)).toBe(quiz);
    const two = '```quiz\n{"multi": false, "questions": [{"question": "A?", "options": ["x", "y"], "answer": 0}, {"question": "B?", "options": ["x", "y"], "answer": 1}]}\n```';
    expect(quizQuestionAsChoices(two)).toBe(two);
    expect(quizQuestionAsChoices("```quiz\n{not json\n```")).toBe("```quiz\n{not json\n```");
  });

  it("lets a pick from it count as an answer", () => {
    expect(answersChoices("I can boil water", asked)).toBe(true);
  });
});
