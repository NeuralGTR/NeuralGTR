// The browser app's screenshot (docs/product/web.md#readme-images): a chat with a chart, as docs/images/app-chat-dark.png.
// The README's demo is demo.mjs. Needs Google Chrome and the web app running on :3000 (cd web && npm run dev).
//   node scripts/readme/screenshots.mjs [--chrome PATH] [--url http://localhost:3000]
// The chats shown are sample data put in localStorage of a throwaway Chrome profile, and nothing is sent to a model.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "docs/images");
const app = arg("--url", "http://localhost:3000");
const chrome = arg("--chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
const port = 9333;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "neuralgtr-shots-"));
const proc = spawn(chrome, ["--headless", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tab;
for (let i = 0; i < 40 && !tab; i++) {
  await sleep(250);
  tab = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" }).then((r) => r.json(), () => undefined);
}
if (!tab) throw new Error("Chrome did not start; pass --chrome PATH");

// ---- Sample data --------------------------------------------------------------------------------------------------
const now = Date.now(), H = 3600e3;
const id = () => crypto.randomUUID();
const chart = '```chart\n' + JSON.stringify({ type: "bar", title: "Spending by month", x: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"], series: [{ name: "Groceries", data: [412, 388, 455, 430, 401, 468] }, { name: "Eating out", data: [120, 95, 160, 140, 185, 150] }], unit: "$" }) + '\n```';
const chat = (title, ago, user, reply, stats) => ({ id: id(), title, named: true, updatedAt: now - ago * H, messages: [
  { id: id(), role: "user", content: user, createdAt: now - (ago + 0.01) * H },
  { id: id(), role: "assistant", createdAt: now - ago * H, content: reply, ...(stats ? { stats } : {}) }] });
const convs = [
  chat("Spending by month", 0.2, "Chart my groceries and eating out for the first half of the year from the bank export.",
    "Here are both categories by month from your export.\n\n" + chart +
    "\n\n| Month | Groceries | Eating out | Total |\n| --- | --- | --- | --- |\n| Jan | $412 | $120 | $532 |\n| Feb | $388 | $95 | $483 |\n| Mar | $455 | $160 | $615 |\n| Apr | $430 | $140 | $570 |\n| May | $401 | $185 | $586 |\n| Jun | $468 | $150 | $618 |\n\nEating out rose the most: May was almost double February.",
    { tokens: 236, ms: 3300 }),
  chat("Python: dedupe a CSV", 3, "Write a Python function that removes duplicate rows from a CSV, keeping the first.",
    "```python\nimport csv\n\ndef dedupe(src: str, dst: str) -> int:\n    seen, kept = set(), 0\n    with open(src, newline=\"\") as f, open(dst, \"w\", newline=\"\") as g:\n        reader, writer = csv.reader(f), csv.writer(g)\n        for row in reader:\n            key = tuple(row)\n            if key not in seen:\n                seen.add(key)\n                writer.writerow(row)\n                kept += 1\n    return kept\n```\n\nIt streams the file, so memory grows only with the number of distinct rows."),
  chat("Weekend trip ideas", 26, "Ideas for a weekend trip?", "Sure."),
  chat("Explain grouped-query attention", 50, "Explain GQA", "GQA shares key/value heads."),
  chat("Spanish practice", 120, "Hola", "¡Hola!"),
];
const settings = { tips: false, tipsSeen: [] };

// Stands in for the page's fetch before any of its scripts run: /api/models a sample list of the hosted open models, reads
// that call no model go through, and everything else gets a 503, so the picture is the same on any server and no model is woken.
const fakeFetch = `(() => {
  const real = window.fetch.bind(window);
  const pass = /^\\/api\\/(version|account)(\\?|$)/;
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/") || pass.test(url.pathname)) return real(input, init);
    if (url.pathname === "/api/models") return Response.json({ data: [{ id: "gemma-4-26b-a4b", context_length: 131072, vision: true }, { id: "qwen4-35b-a3b", context_length: 131072 }] });
    return new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } });
  };
})();`;

// ---- Chrome -------------------------------------------------------------------------------------------------------
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let n = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((r) => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(r.result.data, "base64"));
  console.log("saved", `docs/images/${name}.png`);
};
const setup = (w, h, scheme, scale = 2) => Promise.all([
  send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false }),
  send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }),
]);
const open = async (chats) => {
  await send("Page.navigate", { url: `${app}/app` });
  await sleep(2500);
  await evalJs(`localStorage.clear();
    localStorage.setItem("neuralgtr.conversations.v1", ${JSON.stringify(JSON.stringify(chats))});
    localStorage.setItem("neuralgtr.settings.v1", ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem("neuralgtr.signupNudge", "0");
    localStorage.setItem("neuralgtr.welcome", "1"); true`);
  await send("Page.reload");
  await sleep(6000);
};
const openChart = async () => {
  await evalJs(`[...document.querySelectorAll("a,button,[role=button],li,div,span")].reverse().find((e) => e.textContent.trim() === "Spending by month")?.click()`);
  await sleep(2500);
  await evalJs(`[...document.querySelectorAll("p,div")].find((e) => e.children.length === 0 && e.textContent.startsWith("Chart my groceries"))?.scrollIntoView({ block: "start" })`);
  await sleep(800);
};

await send("Page.enable");
await send("DOM.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: fakeFetch });
fs.mkdirSync(out, { recursive: true });
await setup(1440, 900, "dark", 2000 / 1440);
await open(convs);
await openChart();
await shot("app-chat-dark");
ws.close();
await new Promise((r) => { proc.once("exit", r); proc.kill(); });
fs.rmSync(profile, { recursive: true, force: true });
