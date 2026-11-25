import { describe, expect, it } from "vitest";

import { answerKeyComment, answerKeyPrompt, finishQuestion, solveArithmetic, splitTextFlashcards, splitTextQuiz, unansweredQuestions } from "./quiz";
import { stripHint, visualHint, visualRequest, visualSkipsSearch } from "./visuals";

// What gtr-1-9b-ft-chat actually wrote for "quiz me on the multiplication table" with the hint.
const MODEL_QUIZ = `### Quiz: Multiplication Table

#### Question 1
**Question:** What is 3 x 3?

A) 12  
B) 9  
C) 8  
D) 18  

**Answer:** B) 9

**Explanation:**  
3 x 3 is 9.

---

**Question 2:**  

**Question:** What is 4 x 5?  

A) 30  
B) 32  
C) 20  
D) 25  

**Answer:** B) 20  

**Explanation:**  
4 x 5 = 20.  

---

Good luck!`;

describe("splitTextQuiz", () => {
  it("reads the format the model writes, headings and bold included", () => {
    const r = splitTextQuiz(MODEL_QUIZ);
    expect(r?.quiz?.title).toBe("Multiplication Table");
    expect(r?.quiz?.questions).toEqual([
      { question: "What is 3 x 3?", options: ["12", "9", "8", "18"], answers: [1], explanation: "3 x 3 is 9." },
      // "B) 20" names the wrong letter; the option text wins.
      { question: "What is 4 x 5?", options: ["30", "32", "20", "25"], answers: [2], explanation: "4 x 5 = 20." },
    ]);
    expect(r?.before).toBe("");
    expect(r?.after).toBe("Good luck!");
  });

  it("reads the requested compact format with an intro", () => {
    const r = splitTextQuiz(`Here is a short quiz.

**1. Capital of France?**
A) Rome
B) Paris
Answer: B
Explanation: Paris is the capital.

**2. Largest planet?**
A) Jupiter
B) Mars
C) Venus
Answer: A`);
    expect(r?.before).toBe("Here is a short quiz.");
    expect(r?.quiz?.questions.map((q) => [q.question, q.answers])).toEqual([
      ["Capital of France?", [1]],
      ["Largest planet?", [0]],
    ]);
    expect(r?.quiz?.questions[1].explanation).toBeUndefined();
  });

  it("leaves a single worked multiple-choice question as text", () => {
    expect(splitTextQuiz("Which is right?\nA) x\nB) y\nAnswer: A")).toBeNull();
    expect(splitTextQuiz("1. What is 2 x 3?\n2. What is 3 x 4?")).toBeNull();
    expect(splitTextQuiz("Just a normal reply.")).toBeNull();
  });

  it("hides a quiz while it streams", () => {
    const r = splitTextQuiz("Intro line.\n\n**1. Q?**\nA) a\nB) b\nAnswer: A", true);
    expect(r).toEqual({ before: "Intro line.", quiz: null, after: "" });
  });
});

describe("splitTextFlashcards", () => {
  it("reads Front/Back pairs", () => {
    const r = splitTextFlashcards(`Here are your cards.

**Card 1**
Front: Hola
Back: Hello

Front: Adiós
Back: Goodbye

**Front:** Gracias
**Back:** Thank you`);
    expect(r?.before).toBe("Here are your cards.");
    expect(r?.cards?.cards).toEqual([
      { front: "Hola", back: "Hello" },
      { front: "Adiós", back: "Goodbye" },
      { front: "Gracias", back: "Thank you" },
    ]);
  });

  it("needs at least three cards", () => {
    expect(splitTextFlashcards("Front: a\nBack: b")).toBeNull();
  });
});

describe("visual requests", () => {
  it("detects what a message asks for", () => {
    expect(visualRequest("quiz me on the multiplication table")).toBe("quiz");
    expect(visualRequest("Make flashcards for Spanish verbs")).toBe("flashcards");
    expect(visualRequest("draw a flowchart of login")).toBe("diagram");
    expect(visualRequest("plot GDP by year")).toBe("chart");
    expect(visualRequest("show the multiplication table")).toBe("table");
    expect(visualRequest("what is 7 x 8?")).toBeNull();
  });

  it("wraps the hint so the server can strip it from search queries", () => {
    const hint = visualHint("quiz me on rivers");
    expect(hint).toContain("Answer: B");
    expect(stripHint(`quiz me on rivers${hint}`)).toBe("quiz me on rivers");
    expect(visualHint("hello")).toBe("");
  });

  it("skips automatic search only for quizzes and flashcards", () => {
    expect(visualSkipsSearch("quiz")).toBe(true);
    expect(visualSkipsSearch("chart")).toBe(false);
    expect(visualSkipsSearch(null)).toBe(false);
  });
});

// What the 9B wrote in the app: questions and options, no answers, wrong and repeated options.
const NO_ANSWERS = `**1. What is 2 x 5?**
A) 20
B) 10
C) 5
d) 5

**2. What is 6 x 3?**
a) 12
b) 6
c) 6
d) 12

3. Which planet is largest?
a) Mars
b) Jupiter
c) Venus`;

describe("quiz repair", () => {
  it("solves arithmetic exactly and merges repeated options", () => {
    expect(solveArithmetic("What is 7 x 6?")).toBe(42);
    expect(solveArithmetic("What's 3 + 4 × 2?")).toBe(11);
    expect(solveArithmetic("12 ÷ (2 + 1) =")).toBe(4);
    expect(solveArithmetic("What is the capital of France?")).toBeNull();
    expect(finishQuestion("What is 2 x 5?", ["20", "10", "5", "5"], [])).toMatchObject({ options: ["20", "10", "5"], answers: [1] });
    // No right option: the right value replaces the last one, whatever the model said.
    expect(finishQuestion("What is 6 x 3?", ["12", "6", "6", "12"], [0])).toMatchObject({ options: ["12", "18"], answers: [1], explanation: "6 x 3 = 18." });
  });

  it("asks for an answer key only for what it can't work out, and reads it back", () => {
    const missing = unansweredQuestions(NO_ANSWERS);
    expect(missing).toEqual([{ n: 3, question: "Which planet is largest?", options: ["Mars", "Jupiter", "Venus"] }]);
    expect(answerKeyPrompt(missing)).toContain("3. Which planet is largest?\nA) Mars");
    const key = answerKeyComment("Sure:\n3 = B", missing);
    expect(key).toBe("\n\n<!-- answer-key: 3=B -->");
    expect(answerKeyComment("no idea", missing)).toBe("");
    const quiz = splitTextQuiz(NO_ANSWERS + key)?.quiz;
    expect(quiz?.questions.map((q) => q.options[q.answers[0]])).toEqual(["10", "18", "Jupiter"]);
    expect(unansweredQuestions(NO_ANSWERS + key)).toEqual([]);
    // A question whose options are all the same can't be played, so it isn't asked about.
    expect(unansweredQuestions(NO_ANSWERS + "\n\n4. What is 8 x a?\nA) 16\nB) 16\nC) 16")).toHaveLength(1);
  });

  it("skips an Options: label and a repeated answer line", () => {
    const r = splitTextQuiz(`**Question:** Capital of Italy?

**Options:**
A) Rome
B) Milan

**Correct Answer:** A) Rome

**Explanation:**
Rome is the capital.

**Correct Answer:** A

---

**Question:** Capital of Spain?

**Options:**
A) Madrid
B) Seville

**Correct Answer:** A`);
    expect(r?.quiz?.questions).toEqual([
      { question: "Capital of Italy?", options: ["Rome", "Milan"], answers: [0], explanation: "Rome is the capital." },
      { question: "Capital of Spain?", options: ["Madrid", "Seville"], answers: [0] },
    ]);
  });
});
