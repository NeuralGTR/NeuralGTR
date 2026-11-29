// README banner and app screenshots (docs/product/web.md#readme-images).
// Needs Google Chrome and the web app running on :3000 (cd web && npm run dev).
//   node scripts/readme/screenshots.mjs [--chrome PATH] [--url http://localhost:3000]
// Writes docs/images/*.png. The chats shown are sample data put in localStorage of a
// throwaway Chrome profile; nothing is sent to a model.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const now = Date.now(), H = 3600e3;
const id = () => crypto.randomUUID();
const chart = '```chart\n' + JSON.stringify({type:"bar",title:"GTR model sizes",x:["gtr-1-nano","gtr-1-mini","gtr-1-lite"],series:[{name:"Parameters",data:[5.05,100.7,502]}],unit:"M"}) + '\n```';
const convs = [
 { id: id(), title: "GTR model sizes", named: true, updatedAt: now - 0.2*H, messages: [
   { id: id(), role: "user", content: "Chart how the GTR models compare in size.", createdAt: now - 0.21*H },
   { id: id(), role: "assistant", createdAt: now - 0.2*H, stats: { tokens: 212, ms: 3100 }, content:
"The three from-scratch GTR models share one architecture (RMSNorm, RoPE, grouped-query attention, SwiGLU); only the config changes.\n\n" + chart +
"\n\n| Model | Params | Layers | Context | Trains on |\n| --- | --- | --- | --- | --- |\n| `gtr-1-nano` | 5.05M | 4 | 512 | a MacBook |\n| `gtr-1-mini` | 100.7M | 12 | 1024 | one GPU |\n| `gtr-1-lite` | 502M | 26 | 2048 | 8 GPUs |\n\nEach step up is roughly 20x / 5x more parameters, so `gtr-1-lite` is about 100 times `gtr-1-nano`." } ] },
 { id: id(), title: "Python: dedupe a CSV", named: true, updatedAt: now - 3*H, messages: [
   { id: id(), role: "user", content: "Write a Python function that removes duplicate rows from a CSV, keeping the first.", createdAt: now - 3.1*H },
   { id: id(), role: "assistant", createdAt: now - 3*H, content: "```python\nimport csv\n\ndef dedupe(src: str, dst: str) -> int:\n    seen, kept = set(), 0\n    with open(src, newline=\"\") as f, open(dst, \"w\", newline=\"\") as g:\n        reader, writer = csv.reader(f), csv.writer(g)\n        for row in reader:\n            key = tuple(row)\n            if key not in seen:\n                seen.add(key)\n                writer.writerow(row)\n                kept += 1\n    return kept\n```\n\nIt streams the file, so memory grows only with the number of distinct rows." } ] },
 { id: id(), title: "Weekend trip ideas", named: true, updatedAt: now - 26*H, messages: [{ id: id(), role: "user", content: "Ideas for a weekend trip?", createdAt: now - 26*H },{ id: id(), role: "assistant", content: "Sure.", createdAt: now-26*H }] },
 { id: id(), title: "Explain grouped-query attention", named: true, updatedAt: now - 50*H, messages: [{ id: id(), role: "user", content: "Explain GQA", createdAt: now - 50*H },{ id: id(), role: "assistant", content: "GQA shares key/value heads.", createdAt: now-50*H }] },
 { id: id(), title: "Spanish practice", named: true, updatedAt: now - 120*H, messages: [{ id: id(), role: "user", content: "Hola", createdAt: now - 120*H },{ id: id(), role: "assistant", content: "¡Hola!", createdAt: now-120*H }] },
];
const settings = { tips: false, tipsSeen: [] };

const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let n = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJs = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (name) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(r.result.data, "base64"));
  console.log("saved", `docs/images/${name}.png`);
};
const setup = (w, h, scheme, scale = 2, mobile = false) => Promise.all([
  send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile }),
  send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] }),
]);
const open = async (welcome = false) => {
  await send("Page.navigate", { url: `${app}/app` });
  await sleep(2500);
  await evalJs(`localStorage.clear();
    localStorage.setItem("neuralgtr.conversations.v1", ${JSON.stringify(JSON.stringify(convs))});
    localStorage.setItem("neuralgtr.settings.v1", ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem("neuralgtr.signupNudge", "0");
    ${welcome ? "" : 'localStorage.setItem("neuralgtr.welcome", "1");'} true`);
  await send("Page.reload");
  await sleep(6000);
};
const openChart = async () => {
  await evalJs(`[...document.querySelectorAll("a,button,[role=button],li,div,span")].reverse().find((e) => e.textContent.trim() === "GTR model sizes")?.click()`);
  await sleep(2500);
  await evalJs(`[...document.querySelectorAll("p,div")].find((e) => e.children.length === 0 && e.textContent.startsWith("Chart how the GTR"))?.scrollIntoView({ block: "start" })`);
  await sleep(800);
};

await send("Page.enable");
fs.mkdirSync(out, { recursive: true });
const banner = pathToFileURL(path.join(root, "scripts/readme/banner.html")).href;
for (const mode of ["dark", "light"]) {
  await setup(1280, 400, mode);
  await send("Page.navigate", { url: `${banner}?mode=${mode}` });
  await sleep(2500);
  await shot(`banner-${mode}`);
}
const desk = 2000 / 1440; // 2000 px wide files
await setup(1440, 900, "dark", desk); await open(); await openChart(); await shot("app-chat-dark");
await setup(1440, 900, "light", desk); await open(); await shot("app-home-light");
await setup(1440, 900, "light", desk); await open(true); await shot("app-welcome-light");
await setup(390, 844, "dark", 2, true); await open(); await shot("app-phone-dark");
await setup(390, 844, "light", 2, true); await open(); await shot("app-phone-light");
ws.close();
await new Promise((r) => { proc.once("exit", r); proc.kill(); });
fs.rmSync(profile, { recursive: true, force: true });
