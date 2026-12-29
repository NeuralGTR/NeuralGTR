import { describe, expect, it } from "vitest";

import type { Memory } from "@/types/chat";

import { chatToolSet, chatToolSpecs, chatToolsPrompt, describeToolCall, offeredTool } from "./chat-tools";
import type { McpToolInfo } from "./mcp-tools";
import { MEMORY_TOOLS, runMemoryTool } from "./memory-tools";
import { WEB_TOOLS, describeWebCall } from "./web-tools";
import { SKILL_TOOL } from "./skill-tools";

let n = 0;
const opts = { newId: () => `m${++n}`, now: 1000 };
const mem = (text: string, extra: Partial<Memory> = {}): Memory => ({ id: text, text, createdAt: 0, ...extra });

describe("memory tools", () => {
  it("remembers a new fact once", () => {
    const r = runMemoryTool("remember", { fact: "Lives in Lisbon", category: "identity" }, [], opts);
    expect(r.ok).toBe(true);
    expect(r.memories?.map((m) => [m.text, m.category])).toEqual([["Lives in Lisbon", "identity"]]);
    const again = runMemoryTool("remember", { fact: "Lives in Lisbon" }, r.memories!, opts);
    expect(again.memories).toBeUndefined();
    expect(again.output).toContain("Already remembered");
  });

  it("forgets the best match, but never a pinned one", () => {
    const list = [mem("Has a dog called Rex"), mem("Works as a nurse", { pinned: true })];
    const r = runMemoryTool("forget", { fact: "the dog" }, list, opts);
    expect(r.memories?.map((m) => m.text)).toEqual(["Works as a nurse"]);
    const pinned = runMemoryTool("forget", { fact: "works as a nurse" }, list, opts);
    expect(pinned.ok).toBe(false);
    expect(pinned.memories).toBeUndefined();
    expect(runMemoryTool("forget", { fact: "quantum chromodynamics" }, list, opts).memories).toBeUndefined();
  });

  it("replaces the memory a changed fact makes untrue, never a pinned one", () => {
    const list = [mem("The user's name is Sam.", { category: "identity" }), mem("The user lives in Lisbon.", { category: "identity" })];
    const r = runMemoryTool("remember", { fact: "The user lives in Porto.", category: "identity", replaces: "lives in Lisbon" }, list, opts);
    expect(r.memories?.map((m) => m.text)).toEqual(["The user's name is Sam.", "The user lives in Porto."]);
    expect(r.output).toContain('"The user lives in Lisbon." is now "The user lives in Porto."');
    const pinned = [mem("The user lives in Lisbon.", { category: "identity", pinned: true })];
    const kept = runMemoryTool("remember", { fact: "The user lives in Porto.", category: "identity", replaces: "Lisbon" }, pinned, opts);
    expect(kept.memories?.map((m) => m.text)).toEqual(["The user lives in Lisbon.", "The user lives in Porto."]);
    expect(kept.output).toContain("is pinned");
  });

  it("shows what else is saved about a new fact, so a model that didn't say what it replaces can forget it", () => {
    // Seen with Qwen4 35B: "I quit nursing ... we moved to Porto" saved as a new fact beside "lives in Lisbon".
    const list = [mem("The user lives in Lisbon.", { category: "identity" }), mem("The user has a cat named Miso.", { category: "relationship" })];
    const r = runMemoryTool("remember", { fact: "The user lives in Porto.", category: "identity" }, list, opts);
    expect(r.memories).toHaveLength(3);
    expect(r.output).toContain("forget any that this makes untrue):\n- The user lives in Lisbon.");
    expect(r.output).not.toContain("Miso");
  });

  it("recalls matching facts without changing anything", () => {
    const list = [mem("Has a dog called Rex"), mem("Works as a nurse")];
    const r = runMemoryTool("recall", { query: "dog" }, list, opts);
    expect(r.output).toBe("- Has a dog called Rex");
    expect(r.memories).toBeUndefined();
  });

  it("keeps project memories to their project", () => {
    const list = [mem("Uses Postgres", { projectId: "p1" })];
    expect(runMemoryTool("recall", { query: "Postgres" }, list, { ...opts, projectId: "p2" }).output).toContain("Nothing");
    expect(runMemoryTool("recall", { query: "Postgres" }, list, { ...opts, projectId: "p1" }).output).toContain("Uses Postgres");
  });
});

describe("chat tool sets", () => {
  it("offers memory tools only where memory is used, and web tools only with search on", () => {
    const base = { computer: false, webSearch: false, autoSearch: true, research: false, memory: true, privateOrShared: false, seesScreen: false };
    expect(chatToolSet(base)).toEqual({ computer: false, screen: false, browser: false, web: true, memory: true, recall: true, skills: false, mcp: [], media: [], code: false });
    expect(chatToolSet({ ...base, privateOrShared: true }).memory).toBe(false);
    expect(chatToolSet({ ...base, autoSearch: false }).web).toBe(false);
    const set = chatToolSet(base);
    expect(chatToolSpecs(set)).toHaveLength(WEB_TOOLS.length + MEMORY_TOOLS.length);
    expect(offeredTool("remember", set)).toBe(true);
    expect(offeredTool("run_terminal", set)).toBe(false);
    expect(chatToolsPrompt(set)).toContain("web_search");
    expect(chatToolsPrompt({ computer: false, screen: false, browser: false, web: false, memory: false, recall: false, skills: false, mcp: [], media: [], code: false })).toBe("");
  });

  it("leaves recall out when every memory is already in the prompt", () => {
    // Seen with Qwen4 35B: "what's my name" with the name in the prompt called recall, after writing the fact out.
    const base = { computer: false, webSearch: false, autoSearch: false, research: false, memory: true, privateOrShared: false, seesScreen: false };
    const names = (s: ReturnType<typeof chatToolSet>) => (chatToolSpecs(s) as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names(chatToolSet(base))).toEqual(["remember", "forget", "recall"]);
    expect(names(chatToolSet({ ...base, memoryRecall: false }))).toEqual(["remember", "forget"]);
  });

  it("offers continue_in_code where Code is on this computer, never in a private or shared chat", () => {
    const base = { computer: false, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: false };
    const names = (s: ReturnType<typeof chatToolSet>) => (chatToolSpecs(s) as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names(chatToolSet(base))).toEqual([]);
    const desktop = chatToolSet({ ...base, code: true });
    expect(names(desktop)).toEqual(["continue_in_code"]);
    expect(offeredTool("continue_in_code", desktop)).toBe(true);
    expect(offeredTool("continue_in_code", chatToolSet(base))).toBe(false);
    expect(chatToolSet({ ...base, code: true, privateOrShared: true }).code).toBe(false);
    expect(chatToolsPrompt(desktop)).toContain("call continue_in_code");
    expect(describeToolCall("continue_in_code", { task: "x", project: "site" }, true)).toBe("Moving the task to Code (site)");
  });

  it("offers picture and video generation only for the kinds the user's providers make, never in private or shared chats", () => {
    const base = { computer: false, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: false };
    const names = (s: ReturnType<typeof chatToolSet>) => (chatToolSpecs(s) as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names(chatToolSet(base))).toEqual([]);
    const images = chatToolSet({ ...base, media: ["image"] });
    expect(names(images)).toEqual(["generate_image"]);
    expect(offeredTool("generate_image", images)).toBe(true);
    expect(offeredTool("generate_video", images)).toBe(false);
    expect(names(chatToolSet({ ...base, media: ["image", "video"] }))).toEqual(["generate_image", "generate_video"]);
    expect(chatToolSet({ ...base, media: ["image", "video"], privateOrShared: true }).media).toEqual([]);
    expect(describeToolCall("generate_video", { prompt: "a fox in snow" }, true)).toBe("Making a video: a fox in snow");
  });

  it("offers the user's browser only while the extension is connected, with its prompt and its call lines", () => {
    const base = { computer: false, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: false };
    expect(offeredTool("user_browser_click", chatToolSet(base))).toBe(false);
    const set = chatToolSet({ ...base, browser: true });
    const names = (chatToolSpecs(set) as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names).toContain("user_browser_snapshot");
    expect(names.every((n) => n.startsWith("user_browser_"))).toBe(true);
    expect(offeredTool("user_browser_click", set)).toBe(true);
    // Code's docked browser tools are another set: a chat never runs them.
    expect(offeredTool("browser_click", set)).toBe(false);
    expect(chatToolsPrompt(set)).toContain("user_browser_");
    expect(describeToolCall("user_browser_navigate", { url: "https://example.com" })).toMatch(/example\.com/);
  });

  it("offers the skill tool when there are skills", () => {
    const set = chatToolSet({ computer: false, webSearch: false, autoSearch: false, research: false, memory: false, skills: true, privateOrShared: false, seesScreen: false });
    expect(chatToolSpecs(set)).toEqual([SKILL_TOOL]);
    expect(offeredTool("skill", set)).toBe(true);
  });

  it("offers your MCP servers' tools by name, and only the ones the desktop app listed", () => {
    const mcp: McpToolInfo[] = [
      { name: "mcp__github__list_issues", server: "github", tool: "list_issues", description: "List issues", inputSchema: { type: "object", properties: {} }, readOnly: true },
      { name: "mcp__github__create_issue", server: "github", tool: "create_issue", description: "", inputSchema: { type: "object", properties: {} }, readOnly: false },
    ];
    const set = chatToolSet({ computer: false, webSearch: false, autoSearch: false, research: false, memory: false, mcp, privateOrShared: false, seesScreen: false });
    const specs = chatToolSpecs(set) as { function: { name: string; description: string } }[];
    expect(specs.map((t) => t.function.name)).toEqual(["mcp__github__list_issues", "mcp__github__create_issue"]);
    expect(specs[1].function.description).toBe("[MCP server github] create_issue");
    expect(offeredTool("mcp__github__create_issue", set)).toBe(true);
    // A tool from a server that's gone (or a made-up name) isn't run.
    expect(offeredTool("mcp__github__delete_repo", set)).toBe(false);
    expect(chatToolsPrompt(set)).toContain("MCP servers (github)");
    expect(describeToolCall("mcp__github__list_issues", {}, true)).toBe("Using list_issues (github)");
    expect(chatToolsPrompt(chatToolSet({ computer: false, webSearch: false, autoSearch: false, research: false, memory: false, privateOrShared: false, seesScreen: false }))).toBe("");
  });

  it("describes web calls", () => {
    expect(describeWebCall("web_search", { query: "rust 2026" })).toBe("Searched the web: rust 2026");
    expect(describeWebCall("fetch_url", { url: "https://a.b" }, true)).toBe("Reading https://a.b");
  });
});
