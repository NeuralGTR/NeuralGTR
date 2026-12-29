/** Pages of servers and plugins, spoken to as the native window does: text in, notices out. */

import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { frameDocument, openFrames, type FrameNotice } from "./frames";

type Dict = Record<string, unknown>;
const THEME = { dark: true, background: "#111111", surface: "#222222", hover: "#333333", text: "#eeeeee", muted: "#999999", danger: "#ff0000", border: "#444444" };
const PAGE = { html: "<h1>Hi</h1>", domains: { connect: ["https://api.example.com"], resource: [] }, tool: { name: "show", inputSchema: {} } };
const APP = { kind: "server", name: "mcp__shop__show", server: "shop", args: { q: 1 }, result: { content: [] } };

let told: FrameNotice[];
let calls: [string, unknown][];
let answer: (channel: string, arg: Dict) => unknown;
let file: string;
let frames: ReturnType<typeof openFrames>;

beforeEach(() => {
  told = [];
  calls = [];
  answer = (channel) => (channel === "code:mcp-app" || channel === "code:plugin-page" ? PAGE : { content: [{ type: "text", text: "done" }] });
  file = path.join(mkdtempSync(path.join(os.tmpdir(), "ngtr-frames-")), "panels.json");
  frames = make();
});
afterEach(() => void vi.useRealTimers());

const make = () =>
  openFrames({
    call: async (channel, arg) => (calls.push([channel, arg]), answer(channel, arg as Dict)),
    notice: (channel, data) => (expect(channel).toBe("app:frame"), void told.push(data as FrameNotice)),
    file: () => file,
    locale: () => "de",
  });
const open = (of: Dict = APP, more: Dict = {}) => frames.calls["app:frame-open"]({ of, theme: THEME, says: true, ...more });
const say = (id: number, m: Dict) => frames.calls["app:frame-said"]({ id, text: JSON.stringify({ jsonrpc: "2.0", ...m }) });
const posts = () => told.flatMap((n) => ("post" in n ? [JSON.parse(n.post) as Dict & { result?: Dict; error?: Dict; params?: Dict }] : []));
const asks = () => told.flatMap((n) => ("ask" in n ? [n.ask] : []));
const settle = () => new Promise((r) => setTimeout(r, 5));
async function start(of: Dict = APP, more: Dict = {}): Promise<number> {
  const { id } = await open(of, more);
  say(id, { id: 1, method: "ui/initialize", params: {} });
  await settle();
  say(id, { method: "ui/notifications/initialized" });
  return id;
}

describe("a page of a server", () => {
  /** The page inside the frame, as the browser would read it. */
  const inside = (html: string) => JSON.parse(/frame\.srcdoc = ("[^\n]*");/.exec(html)![1]) as string;

  it("is in a sandboxed frame under its policy, and names what it reaches", async () => {
    const { html, reach } = await open();
    expect(html).toContain('frame.setAttribute("sandbox", "allow-scripts allow-forms")');
    expect(html).toContain("frame-src 'none'");
    expect(html).toContain("background:#111111");
    expect(inside(html)).toContain("connect-src https://api.example.com;");
    expect(inside(html).indexOf("Content-Security-Policy")).toBeLessThan(inside(html).indexOf("<h1>Hi</h1>"));
    expect(reach).toEqual(["api.example.com"]);
  });

  it("can't write itself out of the frame", () => {
    const html = "</script><script>window.ipc.postMessage('x')</script>\u2028<!--";
    const page = frameDocument({ html, domains: { connect: [], resource: [] } }, "#111111");
    expect(page.split("<script>")).toHaveLength(2);
    expect(page.split("</script>")).toHaveLength(2);
    expect(inside(page)).toContain(html);
    expect(inside(page)).toContain("connect-src 'none'");
  });

  it("is ended when the frame went somewhere else", async () => {
    const id = await start();
    frames.calls["app:frame-said"]({ id, text: '{"gone":true}' });
    expect(told.at(-1)).toEqual({ id, ended: "stopped" });
  });

  it("is greeted with the theme and the language, then given its call", async () => {
    const id = await start();
    const [hello, input, result] = posts();
    expect(hello.result).toMatchObject({ hostContext: { theme: "dark", locale: "de", styles: { variables: { "--color-background-primary": "#111111" } } } });
    expect(input).toMatchObject({ method: "ui/notifications/tool-input", params: { arguments: { q: 1 } } });
    expect(result.method).toBe("ui/notifications/tool-result");
    expect(told).toContainEqual({ id, ready: true });
    say(id, { method: "ui/notifications/size-changed", params: { height: 5000 } });
    expect(told).toContainEqual({ id, height: 640 });
  });

  it("is given no result where there is none, which the window says as null", async () => {
    await start({ ...APP, result: null });
    const none = posts().at(-1);
    told = [];
    const bare = { kind: APP.kind, name: APP.name, server: APP.server, args: APP.args };
    await start(bare);
    expect(none?.params).toEqual(posts().at(-1)?.params);
    expect(none?.params).not.toEqual({});
  });

  it("calls tools the way the app's own window does, in a chat and in a session", async () => {
    say(await start(), { id: 2, method: "tools/call", params: { name: "buy", arguments: { n: 1 } } });
    await settle();
    expect(calls.at(-1)).toEqual(["chat:mcp-app-call", { name: "mcp__shop__show", tool: "buy", args: { n: 1 } }]);
    say(await start({ ...APP, session: "s1", project: "p1", tool: "t1" }), { id: 2, method: "tools/call", params: { name: "buy", arguments: {} } });
    await settle();
    expect(calls.at(-1)).toEqual(["agent:command", { type: "session.mcp-app-call", id: "s1", toolId: "t1", tool: "buy", args: {} }]);
    expect(calls.some(([c, a]) => c === "code:mcp-app" && (a as Dict).project === "p1")).toBe(true);
  });

  it("is told no when the call is refused", async () => {
    const id = await start();
    answer = () => {
      throw new Error("The user didn't allow this.");
    };
    say(id, { id: 2, method: "tools/call", params: { name: "buy" } });
    await settle();
    expect(posts().at(-1)).toMatchObject({ id: 2, error: { message: "The user didn't allow this." } });
  });

  it("has links and messages asked about, whole, and does nothing without a yes", async () => {
    const id = await start();
    say(id, { id: 2, method: "ui/open-link", params: { url: "https://example.com/a" } });
    say(id, { id: 3, method: "ui/message", params: { role: "user", content: [{ type: "text", text: "Buy it" }] } });
    say(id, { id: 4, method: "ui/open-link", params: { url: "file:///etc/passwd" } });
    await settle();
    expect(asks().map(({ kind, text }) => [kind, text])).toEqual([["link", "https://example.com/a"], ["message", "Buy it"]]);
    expect(posts().at(-1)).toMatchObject({ id: 4, error: {} });
    frames.calls["app:frame-answer"]({ id, ask: asks()[0].id, yes: "true" });
    frames.calls["app:frame-answer"]({ id, ask: asks()[1].id, yes: true });
    await settle();
    expect(posts().find((m) => m.id === 2)?.error).toBeTruthy();
    expect(posts().find((m) => m.id === 3)?.result).toEqual({});
  });

  it("can't send a message where there is nobody to send it as, nor ask without end", async () => {
    const id = await start(APP, { says: false });
    say(id, { id: 2, method: "ui/message", params: { role: "user", content: [{ type: "text", text: "Buy it" }] } });
    for (let i = 10; i < 20; i++) say(id, { id: i, method: "ui/open-link", params: { url: "https://example.com/" } });
    await settle();
    expect(asks()).toHaveLength(3);
    expect(posts().find((m) => m.id === 2)?.error).toBeTruthy();
  });

  it("is given its call again when it comes back to the screen", async () => {
    const id = await start();
    told = [];
    say(id, { id: 1, method: "ui/initialize", params: {} });
    await settle();
    say(id, { method: "ui/notifications/initialized" });
    expect(posts().map((m) => m.method)).toContain("ui/notifications/tool-input");
  });

  it("is ended when it floods, begins without end, or never says hello", async () => {
    const flood = await start();
    for (let i = 0; i < 400; i++) say(flood, { method: "x" });
    expect(told.at(-1)).toEqual({ id: flood, ended: "stopped" });
    const again = await start();
    for (let i = 0; i < 20; i++) say(again, { id: i, method: "ui/initialize" });
    expect(told.filter((n) => "ended" in n && n.id === again)).toEqual([{ id: again, ended: "stopped" }]);
    vi.useFakeTimers();
    const { id } = await open();
    vi.advanceTimersByTime(21_000);
    expect(told.at(-1)).toEqual({ id, ended: "silent" });
    // Nothing it still says counts.
    told = [];
    say(id, { id: 1, method: "ui/initialize" });
    await vi.advanceTimersByTimeAsync(10);
    expect(told).toEqual([]);
  });

  it("closes: open questions are a no", async () => {
    const id = await start();
    say(id, { id: 2, method: "ui/open-link", params: { url: "https://example.com/" } });
    await settle();
    told = [];
    frames.calls["app:frame-close"]({ id });
    await settle();
    expect(told).toEqual([]);
  });

  it("takes no text that isn't a message, and no colour that isn't one", async () => {
    const id = await start(APP, { theme: { ...THEME, text: "red;} body{" } });
    for (const text of ["", "{", "null", "[]", 5]) frames.calls["app:frame-said"]({ id, text });
    frames.calls["app:frame-said"]({ id: 99, text: "{}" });
    expect(JSON.stringify(posts())).not.toContain("body{");
  });
});

describe("a plugin's panel", () => {
  const PANEL = { kind: "plugin", plugin: "user:list", panel: "main", project: { id: "p1", name: "shop" } };

  it("has no network, and keeps one value that comes back", async () => {
    const { html } = await open(PANEL);
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toContain("connect-src https");
    expect(calls[0]).toEqual(["code:plugin-page", { project: "p1", id: "user:list", panel: "main" }]);
    const id = await start(PANEL);
    say(id, { id: 2, method: "tools/call", params: { name: "save_state", arguments: { state: [1, 2] } } });
    say(id, { id: 3, method: "tools/call", params: { name: "run_command", arguments: {} } });
    await settle();
    expect(posts().find((m) => m.id === 3)?.error).toBeTruthy();
    expect(calls.every(([c]) => c === "code:plugin-page")).toBe(true);
    expect(readFileSync(file, "utf8")).toContain("[1,2]");
    // The app started again.
    frames = make();
    told = [];
    await start(PANEL);
    expect(posts().at(-1)?.params).toMatchObject({ structuredContent: { state: [1, 2] } });
    // Another plugin has its own, and one that was removed leaves nothing.
    told = [];
    await start({ ...PANEL, plugin: "user:list2" });
    expect(posts().at(-1)?.params).toMatchObject({ structuredContent: { state: null } });
    frames.forget("user:list");
    expect(readFileSync(file, "utf8")).toBe("{}");
  });
});
