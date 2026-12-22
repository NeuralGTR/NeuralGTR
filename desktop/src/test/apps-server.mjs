/**
 * A real MCP server over stdio with an app, for the tests (docs/product/code.md#mcp-apps). `app.json` beside where it
 * runs gives the page's text, type and `_meta`; `calls.log` gets every tool call it ran, and `hello.log` what each
 * client said it supports.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const PAGE = "ui://shop/cart.html";
const ui = (more) => ({ _meta: { ui: { resourceUri: PAGE, ...more } } });
const TOOLS = [
  { name: "show_cart", annotations: { readOnlyHint: true }, ...ui({}) },
  { name: "no_app", annotations: { readOnlyHint: true } },
  { name: "refresh", annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ["app"] } } },
  { name: "buy", _meta: { ui: { visibility: ["app"] } } },
  { name: "wipe", _meta: { ui: { visibility: ["model"] } } },
].map((t) => ({ description: t.name, inputSchema: { type: "object", properties: {} }, ...t }));

createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  const ok = (r) => send({ id: m.id, result: { resultType: "complete", ...r } });
  if (m.method === "server/discover") return ok({ supportedVersions: ["2026-07-28"], capabilities: { tools: {}, resources: {} } });
  if (m.method === "tools/list") {
    appendFileSync("hello.log", `${JSON.stringify(m.params?._meta ?? {})}\n`);
    return ok({ tools: TOOLS });
  }
  if (m.method === "tools/call") {
    appendFileSync("calls.log", `${m.params.name} ${JSON.stringify(m.params.arguments)}\n`);
    return ok({ content: [{ type: "text", text: `ran ${m.params.name}` }], structuredContent: { items: 2 } });
  }
  if (m.method === "resources/read" && (m.params.uri === PAGE || m.params.uri === "file:///stock.json")) return ok({ contents: [{ uri: m.params.uri, ...JSON.parse(readFileSync("app.json", "utf8")) }] });
  send({ id: m.id, error: { code: -32602, message: "no" } });
});
