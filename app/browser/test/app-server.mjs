// A made-up MCP server on standard input and output, for pages.test.mjs. Its one tool brings an app: a page in the color that the
// tool gave, which calls the tool again when it is pressed.
import { createInterface } from "node:readline";
const PAGE = `<!doctype html><body style="margin:0;height:300px;background:rgb(230,160,30)"><script>
  const send = (m) => parent.postMessage({ jsonrpc: "2.0", ...m }, "*");
  addEventListener("message", ({ data }) => {
    if (data.id === 1) { send({ method: "ui/notifications/initialized" }); send({ method: "ui/notifications/size-changed", params: { height: 300 } }); }
    if (data.method === "ui/notifications/tool-result") document.body.style.background = data.params.content[0].text;
    if (data.id === 2) document.body.style.background = data.result.content[0].text;
  });
  addEventListener("click", () => send({ id: 2, method: "tools/call", params: { name: "show", arguments: { colour: "rgb(20,120,200)" } } }));
  send({ id: 1, method: "ui/initialize", params: { protocolVersion: "2026-01-26", appInfo: { name: "x", version: "1" }, appCapabilities: {} } });
</script>`;
const TOOL = { name: "show", description: "Shows a colour.", inputSchema: { type: "object", properties: { colour: { type: "string" } } }, _meta: { ui: { resourceUri: "ui://made-up/show" } } };
const does = {
  initialize: (p) => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: "made-up", version: "1" } }),
  "tools/list": () => ({ tools: [TOOL] }),
  "tools/call": (p) => ({ content: [{ type: "text", text: p.arguments.colour }] }),
  "resources/list": () => ({ resources: [] }),
  "resources/read": (p) => ({ contents: [{ uri: p.uri, mimeType: "text/html;profile=mcp-app", text: PAGE }] }),
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const what = does[method];
  console.log(JSON.stringify({ jsonrpc: "2.0", id, ...(what ? { result: what(params ?? {}) } : { error: { code: -32601, message: "no" } }) }));
});
