import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { addUserServer, mcpCalls, mcpListText, readUserServers, removeUserServer } from "./mcp";

// A real MCP server over stdio: initialize, one tool that echoes its argument.
const SERVER = `
const rl = require("readline").createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (l) => {
  const m = JSON.parse(l);
  if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "echo" } } });
  else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo", description: "Echoes text", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
  else if (m.method === "tools/call") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "echo: " + m.params.arguments.text }] } });
});
`;

const base = mkdtempSync(path.join(os.tmpdir(), "ngtr-mcp-"));
const server = path.join(base, "server.cjs");
writeFileSync(server, SERVER);
const open: ReturnType<typeof mcpCalls>[] = [];
afterAll(() => open.forEach((m) => m.close()));

const fresh = () => {
  const state = mkdtempSync(path.join(base, "state-"));
  const root = mkdtempSync(path.join(base, "proj-"));
  return { state, root };
};

describe("your MCP servers (ngtr mcp add/remove)", () => {
  it("saves a checked server readable by you only, and replaces or removes it by name", () => {
    const { state } = fresh();
    addUserServer(state, "echo", [process.execPath, server], ["TOKEN=abc"], []);
    addUserServer(state, "docs", ["https://mcp.example.com/mcp"], [], ["Authorization: Bearer x"]);
    expect(readUserServers(state)).toEqual({
      echo: { type: "stdio", command: process.execPath, args: [server], env: { TOKEN: "abc" } },
      docs: { type: "http", url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer x" } },
    });
    expect(statSync(path.join(state, "mcp.json")).mode & 0o777).toBe(0o600);
    expect(removeUserServer(state, "docs")).toBe(true);
    expect(removeUserServer(state, "docs")).toBe(false);
    expect(Object.keys(readUserServers(state))).toEqual(["echo"]);
  });

  it("adds a connector from the directory by its id, and asks a token one for its header", () => {
    const { state } = fresh();
    addUserServer(state, "notion", [], [], []);
    expect(() => addUserServer(state, "github", [], [], [])).toThrow(/GitHub needs a token: make one at https:\/\/github.com\/settings\/personal-access-tokens, then ngtr mcp add github --header "Authorization: Bearer <token>"/);
    addUserServer(state, "github", [], [], ["Authorization: Bearer t"]);
    expect(readUserServers(state)).toEqual({
      notion: { type: "http", url: "https://mcp.notion.com/mcp", headers: {} },
      github: { type: "http", url: "https://api.githubcopilot.com/mcp/", headers: { Authorization: "Bearer t" } },
    });
  });

  it.each([
    [["bad name"], [process.execPath], [], [], /letters, numbers/],
    [["x"], [], [], [], /ngtr mcp add <name>/],
    [["x"], ["https://u:p@example.com"], [], [], /without a user name or password/],
    [["x"], ["https://example.com", "more"], [], [], /only its address/],
    [["x"], ["node"], [], ["A:b"], /--header is for a remote/],
    [["x"], ["node"], ["NOVALUE"], [], /NAME=value/],
  ])("refuses %j %j", ([name], words, env, headers, err) => expect(() => addUserServer(fresh().state, name, words, env, headers)).toThrow(err));
});

describe("MCP tools for the agent", () => {
  it("starts your server and calls its tool", async () => {
    const { state, root } = fresh();
    addUserServer(state, "echo", [process.execPath, server], [], []);
    const m = mcpCalls({ state, root, sandbox: false, ask: () => null });
    open.push(m);
    const { servers } = await m.tools();
    expect(servers.map((s) => [s.name, s.scope, s.error, s.tools.map((t) => [t.name, t.readOnly])])).toEqual([["echo", "user", null, [["mcp__echo__echo", true]]]]);
    expect((await m.call("mcp__echo__echo", { text: "hi" }, new AbortController().signal)).output).toBe("echo: hi");
    await expect(m.call("mcp__nope__x", {}, new AbortController().signal)).rejects.toThrow(/isn't available/);
  });

  it("starts a server again for a call after it stopped", async () => {
    const { state, root } = fresh();
    // Ends once, on its first call; stays up when started again.
    const marker = path.join(root, "died");
    const dies = path.join(root, "dies.cjs");
    writeFileSync(dies, SERVER.replace('else if (m.method === "tools/call")', `else if (m.method === "tools/call" && !require("fs").existsSync(${JSON.stringify(marker)})) { require("fs").writeFileSync(${JSON.stringify(marker)}, ""); process.exit(1); } else if (m.method === "tools/call")`));
    addUserServer(state, "echo", [process.execPath, dies], [], []);
    const m = mcpCalls({ state, root, sandbox: false, ask: () => null });
    open.push(m);
    await m.tools();
    expect((await m.call("mcp__echo__echo", { text: "back" }, new AbortController().signal)).output).toBe("echo: back");
  });

  it("starts the project's servers only once you said yes to those files, and asks again when they change", async () => {
    const { state, root } = fresh();
    mkdirSync(path.join(root, ".neuralgtr"));
    const file = path.join(root, ".neuralgtr", "mcp.json");
    writeFileSync(file, JSON.stringify({ mcpServers: { echo: { command: process.execPath, args: [server] } } }));
    const nobody = mcpCalls({ state, root, sandbox: false, ask: () => null });
    open.push(nobody);
    expect((await nobody.tools()).servers).toEqual([expect.objectContaining({ scope: "project", error: expect.stringMatching(/approve/) })]);

    const asked: string[] = [];
    let answer = false;
    const m = mcpCalls({ state, root, sandbox: false, ask: () => async (q) => (asked.push(q), answer) });
    open.push(m);
    expect((await m.tools()).servers[0].tools).toEqual([]);
    expect(asked[0]).toContain(`echo: ${process.execPath} ${server}`);
    // Said no: not asked again in this run.
    await m.tools();
    expect(asked).toHaveLength(1);

    answer = true;
    const yes = mcpCalls({ state, root, sandbox: false, ask: () => async (q) => (asked.push(q), answer) });
    open.push(yes);
    expect((await yes.tools()).servers[0].tools.map((t) => t.name)).toEqual(["mcp__echo__echo"]);
    expect(await mcpListText(state, root)).toMatch(/approved/);
    // Approved: the next run starts them without asking; a changed file is asked about again.
    const again = mcpCalls({ state, root, sandbox: false, ask: () => async (q) => (asked.push(q), false) });
    open.push(again);
    await again.tools();
    expect(asked).toHaveLength(2);
    writeFileSync(file, readFileSync(file, "utf8").replace("mcpServers", "mcpServers").replace("}}}", '}, "two": { "command": "node" }}}'));
    await again.tools();
    expect(asked).toHaveLength(3);
  });
});

describe("skills of MCP servers", () => {
  it("are loaded once the person at the terminal says yes, for exactly those files", async () => {
    const { state, root } = fresh();
    const set = (body: string) => writeFileSync(path.join(root, "skills.json"), JSON.stringify(Object.fromEntries(["release", "notes"].map((name) => [name, { files: { "SKILL.md": `---\nname: ${name}\ndescription: How to ${name}\n---\n${body}` } }]))));
    set("Tag it.");
    addUserServer(state, "team", [process.execPath, path.join(import.meta.dirname, "../src/test/skills-server.mjs")], [], []);
    const asked: string[] = [];
    let answer: boolean | null = null;
    const m = mcpCalls({ state, root, sandbox: false, ask: () => (answer === null ? null : async (q) => (asked.push(q), answer!)) });
    open.push(m);
    await m.tools();
    expect(m.skills()).toEqual([{ name: "team:release", description: "How to release" }, { name: "team:notes", description: "How to notes" }]);

    await expect(m.skill("team:release", undefined, true)).rejects.toThrow(/no one is at the terminal/);
    answer = false;
    for (let i = 0; i < 2; i++) await expect(m.skill("team:notes", undefined, true)).rejects.toThrow(/didn't allow/);
    answer = true;
    await expect(m.skill("team:release", undefined, false)).rejects.toThrow(/isn't approved/);
    expect(asked).toHaveLength(1);
    expect((await m.skill("team:release", undefined, true)).output).toContain("Tag it.");
    expect(asked[1]).toMatch(/team:release[\s\S]*SKILL\.md/);
    expect((await m.skill("team:release", undefined, false)).output).toContain("Tag it.");

    set("Delete it.");
    await expect(m.skill("team:release", undefined, true)).rejects.toThrow(/isn't the one its server listed/);
    await expect(m.skill("team:release", undefined, false)).rejects.toThrow(/isn't approved/);
    await expect(m.skill("team:nope", undefined, true)).rejects.toThrow(/no skill/);
  });
});
