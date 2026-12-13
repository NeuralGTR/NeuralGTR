// README images (docs/product/web.md#readme-images): the chat screenshot and the demo GIF.
// Needs Google Chrome, ffmpeg (for the GIF) and the web app running on :3000 (cd web && npm run dev).
//   node scripts/readme/screenshots.mjs [--only shot|demo] [--chrome PATH] [--url http://localhost:3000]
// Writes docs/images/app-chat-dark.png and docs/images/demo.gif. The chats shown are sample data put in
// localStorage of a throwaway Chrome profile, and the demo's replies are samples streamed by a stand-in for the page's
// fetch; the desktop app's bridge is a stand-in too (desktop-stand-in.js): nothing is sent to a model. The demo is one
// take driven like a person would: a drawn pointer moves and clicks (real mouse events), text is typed key by key.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.join(root, "docs/images");
const app = arg("--url", "http://localhost:3000");
const only = arg("--only", "");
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

// The demo's messages and the sample replies the stand-in streams back (picked by the message's words).
const askChart = "Chart the populations of the five largest EU countries";
const askSearch = "How tall is the Eiffel Tower now?";
const task = "Two tests in test/ are failing. Find out why and fix them.";
const populations = '```chart\n' + JSON.stringify({ type: "bar", title: "Population, 1 January 2024", x: ["Germany", "France", "Italy", "Spain", "Poland"], series: [{ name: "Population", data: [83.4, 68.4, 59.0, 48.6, 36.6] }], unit: "M" }) + '\n```';
const replies = [
  { when: "five largest", text: `Here they are, in millions (Eurostat, 1 January 2024):\n\n${populations}\n\nGermany alone has more people than Spain and Poland together.` },
  {
    when: "Eiffel",
    search: {
      queries: ["Eiffel Tower height 2024"],
      sources: [
        { n: 1, title: "The Eiffel Tower in figures", url: "https://www.toureiffel.paris/en/the-monument/key-figures", snippet: "Height: 330 metres with the antennas at the top. The iron structure itself is 300 metres tall." },
        { n: 2, title: "Eiffel Tower", url: "https://en.wikipedia.org/wiki/Eiffel_Tower", snippet: "In March 2022 a new digital radio antenna raised the tower's height by six metres, to 330 m." },
      ],
    },
    text: "It's **330 metres** tall, counting the antennas at the top [1]. It grew by 6 metres in March 2022, when a new digital radio antenna was fitted [2]. The iron structure on its own is 300 metres [1].",
  },
];

// Stands in for the page's fetch before any of its scripts run (both images): /api/chat answers with the sample reply as a stream,
// /api/models a sample list of the hosted open models, reads that call no model go through, and everything else gets a
// 503, so the demo is the same on any server and no model is woken.
const fakeFetch = `(() => {
  const real = window.fetch.bind(window);
  const pass = /^\\/api\\/(version|account)(\\?|$)/;
  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/") || pass.test(url.pathname)) return real(input, init);
    if (url.pathname === "/api/models") {
      // This device's connections (the desktop demo's local model) as the server lists them, from the models they name.
      const h = new Headers(init?.headers).get("x-neuralgtr-providers");
      let conns = [];
      try { conns = h ? JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(h.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))) : []; } catch {}
      const own = conns.flatMap((c) => (c.models ?? []).map((m) => ({ id: "ext:" + c.id + ":" + m, context_length: c.context, provider: { id: c.id, kind: c.kind, label: c.label } })));
      return Response.json({ data: [{ id: "gemma-4-26b-a4b", context_length: 131072, vision: true }, { id: "qwen4-35b-a3b", context_length: 131072 }, ...own] });
    }
    if (url.pathname !== "/api/chat") return new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } });
    let asked = "";
    try { const m = JSON.parse(init.body).messages.filter((m) => m.role === "user").at(-1).content; asked = typeof m === "string" ? m : m.map((p) => p.text ?? "").join(" "); } catch {}
    const replies = ${JSON.stringify(replies)};
    const r = replies.find((r) => asked.includes(r.when)) ?? { text: "This is a sample reply." };
    const words = r.text.split(/(?<= )/);
    const enc = new TextEncoder();
    const chunk = (o) => enc.encode("data: " + JSON.stringify(o) + "\\n\\n");
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const body = new ReadableStream({ async start(c) {
      if (r.search) {
        c.enqueue(chunk({ neuralgtr: { search: { status: "searching", queries: r.search.queries } } }));
        await wait(1400);
        c.enqueue(chunk({ neuralgtr: { search: { status: "done", queries: r.search.queries, sources: r.search.sources } } }));
      }
      await wait(600);
      for (const w of words) { c.enqueue(chunk({ choices: [{ index: 0, delta: { content: w } }] })); await wait(40); }
      c.enqueue(chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 412, completion_tokens: words.length * 2, total_tokens: 412 + words.length * 2 } }));
      c.enqueue(enc.encode("data: [DONE]\\n\\n"));
      c.close();
    } });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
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

// Records scenes into one GIF with ffmpeg (each frame kept for as long as it showed). Each scene's `ready` runs first,
// unrecorded (a page load), then its `act` is recorded; the last frame of a scene is held for `hold` seconds.
const record = async (name, scenes) => {
  const dir = fs.mkdtempSync(path.join(profile, "frames-"));
  const frames = [];
  for (const { ready, act, hold = 1 } of scenes) {
    await ready?.();
    const first = frames.length;
    // Screenshots in a loop while `act` runs (headless Chrome's screencast sends no frames), each stamped with its time.
    let recording = true;
    const loop = (async () => {
      while (recording) {
        const t = Date.now() / 1000;
        const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 90 });
        const file = path.join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
        fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
        frames.push({ file, t });
      }
    })();
    await act();
    recording = false;
    await loop;
    if (frames.length > first) frames.at(-1).hold = hold;
  }
  if (frames.length < 2) throw new Error("no frames recorded");
  const list = frames.map((f, i) => `file '${f.file}'\nduration ${(f.hold ?? Math.max(0.02, frames[i + 1].t - f.t)).toFixed(3)}`);
  fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n") + `\nfile '${frames.at(-1).file}'\n`);
  const gif = path.join(out, `${name}.gif`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
    "-vf", "fps=12,scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    gif]);
  console.log("saved", `docs/images/${name}.gif`, `(${(fs.statSync(gif).size / 1e6).toFixed(1)} MB, ${frames.length} frames)`);
};

// ---- A person at the controls --------------------------------------------------------------------------------------
// A drawn pointer (the screenshots have no system cursor) in the page's top layer, so it stays above open dialogs, and
// a ring where it clicks. The clicks themselves are real mouse events at the pointer's spot.
const pointer = `(() => {
  const css = "position:fixed;inset:auto;left:0;top:0;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;";
  let shown = -1;
  const parts = () => {
    let c = document.getElementById("demo-pointer");
    if (!c) {
      c = document.createElement("div");
      c.id = "demo-pointer";
      c.popover = "manual";
      c.style.cssText = css + "width:26px;height:26px;transform:translate(-60px,-60px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.5))";
      c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 2.5v17l4.3-4.1 3 6.6 2.9-1.3-3-6.5h6.1z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>';
      const r = document.createElement("div");
      r.id = "demo-ring";
      r.popover = "manual";
      r.style.cssText = css + "width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,.45);opacity:0";
      document.body.append(r, c);
    }
    // Shown again whenever a dialog opens, so it is the top layer's last (highest) element.
    const open = document.querySelectorAll("dialog[open], [popover]:popover-open:not(#demo-pointer):not(#demo-ring)").length;
    if (open !== shown) { shown = open; for (const e of [document.getElementById("demo-ring"), c]) { if (e.matches(":popover-open")) e.hidePopover(); e.showPopover(); } }
    return { c, r: document.getElementById("demo-ring") };
  };
  window.__pointer = (x, y) => { parts().c.style.transform = "translate(" + (x - 5) + "px," + (y - 2.5) + "px)"; };
  window.__ring = (x, y) => { const { r } = parts(); r.style.left = x - 18 + "px"; r.style.top = y - 18 + "px"; r.animate([{ opacity: 0.9, transform: "scale(.3)" }, { opacity: 0, transform: "scale(1.3)" }], { duration: 500, easing: "ease-out" }); };
})();`;
let at = { x: 640, y: 420 };
const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", ...extra });
// Moves the pointer to (x, y) along an eased path, hovering what it passes.
const glide = async (x, y, ms = 650) => {
  const from = at, steps = Math.max(8, Math.round(ms / 28));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    const p = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
    await evalJs(`window.__pointer(${p.x}, ${p.y})`);
    await mouse("mouseMoved", p.x, p.y, { button: "none" });
    await sleep(ms / steps);
  }
  at = { x, y };
};
// The visible element to aim at: a CSS selector, or text a button, link, option or menu item starts with
// (else the innermost element that says exactly that); waits up to `ms` for it to appear.
const find = async (target, ms = 8000) => {
  const js = `(() => {
    const t = ${JSON.stringify(target)};
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
    let e;
    if (t.css) e = [...document.querySelectorAll(t.css)].filter(seen).at(t.last ? -1 : 0);
    else {
      const all = [...document.querySelectorAll("button,a,[role=button],[role=option],[role=menuitem],[role=tab]")].filter(seen);
      e = all.find((e) => e.textContent.trim().startsWith(t.text)) ?? [...document.querySelectorAll("body *")].filter(seen).reverse().find((e) => e.textContent.trim() === t.text);
    }
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.left + Math.min(r.width / 2, t.left ?? r.width / 2), y: r.top + r.height / 2 };
  })()`;
  for (let t = 0; t < ms; t += 250) {
    const hit = await evalJs(js);
    if (hit) return hit;
    await sleep(250);
  }
  throw new Error(`nothing to aim at: ${JSON.stringify(target)}\n${(await evalJs("document.body.innerText"))?.slice(0, 1500)}`);
};
const click = async (target, ms) => {
  const p = await find(typeof target === "string" ? { text: target } : target);
  await glide(p.x, p.y, ms);
  await sleep(120);
  await evalJs(`window.__ring(${p.x}, ${p.y})`);
  await mouse("mousePressed", p.x, p.y, { clickCount: 1 });
  await sleep(70);
  await mouse("mouseReleased", p.x, p.y, { clickCount: 1 });
};
const type = async (text) => { for (const ch of text) { await send("Input.insertText", { text: ch }); await sleep(38 + Math.random() * 40); } };
const enter = async () => {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
  await send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
};

// The demo, in NeuralGTR Desktop (the bridge is a stand-in, desktop-stand-in.js), as one take: the model picker (a model
// on this computer, your own key, hosted ones), a chart answered by the local model, a question answered from a web
// search with its sources, a Code session fixing two failing tests and its changes, then Settings → Models.
const demo = async () => {
  await setup(1280, 800, "dark", 1);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "desktop-stand-in.js"), "utf8") });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: pointer });
  await record("demo", [{
    ready: async () => {
      await send("Page.navigate", { url: `${app}/app` });
      await sleep(2500);
      await evalJs(`localStorage.clear();
        localStorage.setItem("neuralgtr.conversations.v1", ${JSON.stringify(JSON.stringify(convs.slice(1)))});
        localStorage.setItem("neuralgtr.settings.v1", ${JSON.stringify(JSON.stringify({ ...settings, citations: true }))});
        localStorage.setItem("neuralgtr.signupNudge", "0");
        localStorage.setItem("neuralgtr.setup", "1"); true`);
      await send("Page.reload");
      await sleep(6000);
      await evalJs(`window.__pointer(${at.x}, ${at.y})`);
    },
    act: async () => {
      await sleep(700);
      // A chart, answered by the model on this computer.
      await click({ css: "textarea" });
      await type(askChart);
      await sleep(300);
      await enter();
      await sleep(5200);
      // The picker: models on this computer, your own key, the hosted ones. Then a question that needs today's
      // facts, which searches first and cites what it read.
      await click({ css: '[aria-label^="Model:"]' });
      await sleep(900);
      await glide(at.x + 40, at.y - 330, 900);
      await sleep(400);
      await click("mistral-large-latest");
      await sleep(600);
      await click({ css: "textarea" });
      await type(askSearch);
      await sleep(300);
      await enter();
      await sleep(5000);
      // NeuralGTR Code in a project.
      await click("Code", 900);
      await sleep(2200);
      await click("New session");
      await sleep(1200);
      await click({ css: "textarea" });
      await type(task);
      await sleep(300);
      await enter();
      await sleep(9500);
      // Settings → Models.
      await click({ text: "Settings" }, 900);
      await sleep(1200);
      await click({ text: "Models" });
      await sleep(1600);
      await click({ text: "API keys" });
      await sleep(2200);
    },
    hold: 2,
  }]);
};

await send("Page.enable");
await send("DOM.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: fakeFetch });
fs.mkdirSync(out, { recursive: true });
if (only !== "demo") { const desk = 2000 / 1440; await setup(1440, 900, "dark", desk); await open(convs); await openChart(); await shot("app-chat-dark"); }
if (only !== "shot") await demo();
ws.close();
await new Promise((r) => { proc.once("exit", r); proc.kill(); });
fs.rmSync(profile, { recursive: true, force: true });
