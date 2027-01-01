import { describe, expect, it } from "vitest";

import { NOW_PREFIX, PLACE_PREFIX } from "@/lib/chat/context";

import { chatTools } from "@/lib/chat/api-client";

import { autoDecision, DIRECT_QUERY_CHARS, leaveToModel, offersWebSearch, parsePlan, planPrompt, searchAsTyped, skipForChat } from "./decide";

const today = "2026-11-10";

describe("auto search decision", () => {
  it("answers the user's own date, time and place without searching", () => {
    for (const q of [
      "What is today's date, what day of the week is it, and roughly where am I?",
      "And what time is it for me right now?",
      "what day is it",
      "Where am I?",
    ])
      expect(autoDecision(q, today), q).toBe("skip");
    // The time somewhere else still needs a search (or the model's knowledge).
    expect(autoDecision("What time is it in Tokyo?", today)).not.toBe("skip");
  });

  it("searches for time-sensitive questions", () => {
    for (const q of [
      "What is the current price of Bitcoin?",
      "Who won the most recent Ballon d'Or?",
      "latest news about the election",
      "What's the weather in Paris tomorrow?",
      "What happened in 2026 in Japan?",
      "Who is the CEO of OpenAI?",
    ]) {
      expect(autoDecision(q, today), q).toBe("search");
    }
  });
  it("skips small talk, tasks and attachments", () => {
    for (const q of [
      "hi",
      "Thanks!",
      "Who are you?",
      "Write a poem about the sea",
      "What is the title of my canvas, and which language is its last sentence in?",
      "Is this code correct?",
      "Translate this to French: good morning",
      'Summarize <attachment name="a.txt">text</attachment>',
      "quiz me on the multiplication table",
      "Let's play 20 questions",
      "teach me how fractions work",
      "Give me 5 ideas for a birthday party",
      "Make a study plan for my exams",
      "what is 7 x 8",
      "Tell me a joke",
      "Tell me a short story about a robot who learns to paint.",
      "tell me a funny bedtime story",
    ]) {
      expect(autoDecision(q, today), q).toBe("skip");
    }
  });
  it("never searches questions about GTR itself", () => {
    for (const q of [
      "whats your purpose",
      "What is your purpose?",
      "hey gtr, what are you?",
      "who made you",
      "What can you do?",
      "Are you ChatGPT?",
      "tell me about yourself",
      "what's ur knowledge cutoff",
      "how do you work",
    ]) {
      expect(autoDecision(q, today), q).toBe("skip");
    }
    expect(autoDecision("What is your opinion on the latest iPhone?", today)).toBe("search");
    expect(autoDecision("What is the purpose of the UN?", today)).toBe("ask");
  });
  it("asks the model when unsure", () => {
    expect(autoDecision("What is the capital of Australia?", today)).toBe("ask");
    expect(autoDecision("Tell me about the Wagner Group", today)).toBe("ask");
  });
  it("reads the model's plan", () => {
    expect(parsePlan("NO_SEARCH", "q")).toBeNull();
    expect(parsePlan("", "q")).toBeNull();
    expect(parsePlan("wagner group 2026\nwagner group africa", "Tell me about Wagner", "", today)).toEqual([
      "Tell me about Wagner",
      "wagner group 2026",
      "wagner group africa",
    ]);
  });
});

describe("searching as typed", () => {
  it("searches a short first message as typed", () => {
    expect(searchAsTyped("How do vaccines train the immune system?", "")).toBe(true);
  });
  it("writes queries for follow-ups and long messages", () => {
    expect(searchAsTyped("What did he say about it?", "user: Tell me about the CEO of Nvidia")).toBe(false);
    expect(searchAsTyped("x".repeat(DIRECT_QUERY_CHARS + 1), "")).toBe(false);
  });
  it("ignores the date and location lines, but not for questions about here and now", () => {
    const facts = `${NOW_PREFIX} Tuesday, November 24, 2026 (2026-11-24), 14:05\n${PLACE_PREFIX} Istanbul, Türkiye.`;
    expect(searchAsTyped("How do vaccines train the immune system?", facts)).toBe(true);
    expect(searchAsTyped("weather tomorrow", facts)).toBe(false);
    expect(searchAsTyped("best pizza near me", "")).toBe(false);
  });
});

describe("skipForChat", () => {
  it("answers from the chat's files and from the chat itself", () => {
    expect(skipForChat("that's not whats written in the .txt", false)).toBe(true);
    expect(skipForChat("you said something else earlier", false)).toBe(true);
    expect(skipForChat("who is mentioned most", true)).toBe(true);
    expect(skipForChat("when did we first talk about cougny", true)).toBe(true);
  });
  it("still searches when asked for the web, or in a chat without files", () => {
    expect(skipForChat("search the web for cougny", true)).toBe(false);
    expect(skipForChat("latest news on the election", true)).toBe(false);
    expect(skipForChat("who won the match yesterday", false)).toBe(false);
  });
});

describe("planPrompt", () => {
  it("is unchanged without a conversation (training rows and the frozen eval use this form)", () => {
    const p = planPrompt("Rome", "2026-11-25");
    expect(p).not.toContain("Conversation so far");
    expect(p.endsWith("\n\nMessage: Rome")).toBe(true);
  });

  it("shows the conversation and reads answers in it", () => {
    const p = planPrompt("Rome", "2026-11-25", "assistant: Which trip should I plan? Paris, Rome or Tokyo");
    expect(p).toContain("Conversation so far:\nassistant: Which trip should I plan?");
    expect(p).toContain("answers a question the assistant just asked");
    expect(p.endsWith("Message: Rome")).toBe(true);
  });
});

describe("offersWebSearch", () => {
  // The tools exactly as a chat request sends them (lib/chat/api-client.ts).
  const sent = (o: { autoSearch?: boolean; webSearch?: boolean; research?: boolean; noTools?: boolean }) =>
    chatTools({ codeTool: true, computerAccess: false, mcpTools: [], webSearch: false, autoSearch: false, research: false, ...o });
  it("is true when Auto offers the web_search tool: the model searches by calling it", () => {
    expect(offersWebSearch(sent({ autoSearch: true }))).toBe(true);
  });
  it("is false for a model sent no tools, so Auto searches before its reply", () => {
    expect(offersWebSearch(sent({ autoSearch: true, noTools: true }))).toBe(false);
    expect(offersWebSearch(undefined)).toBe(false);
    expect(offersWebSearch(sent({}))).toBe(false);
  });
  it("stays true after the chat's first tool, when the server doesn't search again: the tools are the same in every round", () => {
    const more = { codeTool: true, computerAccess: false, mcpTools: [], research: false };
    const first = chatTools({ ...more, webSearch: false, autoSearch: true, webTools: true });
    expect(chatTools({ ...more, webSearch: false, autoSearch: false, webTools: true })).toEqual(first);
    expect(offersWebSearch(chatTools({ ...more, webSearch: false, autoSearch: true, webTools: false }))).toBe(false);
  });
  it("ignores malformed tool entries", () => {
    expect(offersWebSearch([null, 3, { function: null }, { function: { name: "web_search" } }])).toBe(true);
    expect(offersWebSearch("web_search")).toBe(false);
  });
});

describe("leaveToModel", () => {
  const tools = chatTools({ codeTool: true, computerAccess: false, mcpTools: [], webSearch: false, autoSearch: true, research: false });
  const today = "2026-11-26";
  it("leaves an open question to a model with web_search", () => {
    expect(leaveToModel(tools, "Tell me about the history of the Roman Empire", today)).toBe(true);
  });
  it("still searches first when the rules are sure the message needs the web, whatever the model", () => {
    // Hosted open models answered these from memory instead of calling the tool (decisions.md, 2026-11-26).
    expect(leaveToModel(tools, "What happened in the election in 2026?", today)).toBe(false);
  });
  it("never leaves it to a model that was sent no web_search tool", () => {
    expect(leaveToModel(undefined, "Tell me about the history of the Roman Empire", today)).toBe(false);
  });
});
