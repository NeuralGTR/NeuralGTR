// README and website images (docs/product/web.md#readme-images): the chat screenshot, the demo GIF and the website's
// screenshots of the app. Needs Google Chrome, ffmpeg (for the GIF) and the web app running on :3000 (cd web && npm run dev).
//   node scripts/readme/screenshots.mjs [--only shot|demo|site] [--chrome PATH] [--url http://localhost:3000]
// Writes docs/images/app-chat-dark.png, docs/images/demo.gif and web/public/site/<screen>-{light,dark}.png. The chats shown are sample data put in
// localStorage of a throwaway Chrome profile, and the demo's reply is a sample streamed by a stand-in for the page's
// fetch; the desktop app's bridge is a stand-in too (desktop-stand-in.js): nothing is sent to a model.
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
const memories = [
  "Prefers short answers with a table when comparing things.",
  "Works in Python and TypeScript; uses uv and pnpm.",
  "Lives in Lisbon; uses euros and the metric system.",
  "Training for a half marathon in April.",
  "Is vegetarian.",
].map((text, i) => ({ id: id(), text, createdAt: now - (i + 1) * 30 * H, updatedAt: now - (i + 1) * 30 * H }));

// The demo: a lease attached and asked about.
const leaseFile = path.join(profile, "Apartment lease.txt");
fs.writeFileSync(leaseFile, `RESIDENTIAL LEASE

1. Parties. This Lease is between the Landlord and the Tenant named on page 1.
2. Notices. Notices to the Landlord go to the address on page 1, in writing.
3. Term. Twelve (12) months, starting on the first day of the month after signing.
4. Rent. $1,850 per month, due on the 1st.
9. Deposit. One month's rent, returned within thirty (30) days after the move-out inspection.
12. Early termination. The Tenant may end this Lease before its term by giving sixty (60) days' written notice
    and paying a fee equal to one (1) month's rent with the notice.
`);
const question = "Can I end this lease early? What would it cost?";
const task = "Two tests in test/ are failing. Find out why and fix them.";
const reply = `Yes. **Clause 12 (Early termination)** lets you end it before the term:

- **Notice:** 60 days, in writing, to the address in clause 2.
- **Fee:** one month's rent, **$1,850**, paid with the notice.
- **Deposit:** back within 30 days of the move-out inspection (clause 9).

> "The Tenant may end this Lease before its term by giving sixty (60) days' written notice…"

So notice on **March 1** ends the lease on **April 30**, and it costs **$1,850** in all.`;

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
    const words = ${JSON.stringify(reply)}.split(/(?<= )/);
    const enc = new TextEncoder();
    const chunk = (o) => enc.encode("data: " + JSON.stringify(o) + "\\n\\n");
    const body = new ReadableStream({ async start(c) {
      await new Promise((r) => setTimeout(r, 700));
      for (const w of words) { c.enqueue(chunk({ choices: [{ index: 0, delta: { content: w } }] })); await new Promise((r) => setTimeout(r, 45)); }
      c.enqueue(chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 412, completion_tokens: 118, total_tokens: 530 } }));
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

// Clicks the button whose text starts with `text` (else the innermost element that says it), waiting up to `ms` for it to appear.
const click = async (text, ms = 8000) => {
  for (let t = 0; t < ms; t += 250) {
    const hit = await evalJs(`(() => { const t = ${JSON.stringify(text)}; const e = [...document.querySelectorAll("button,a,[role=button]")].find((e) => e.textContent.trim().startsWith(t)) ?? [...document.querySelectorAll("body *")].reverse().find((e) => e.textContent.trim() === t); if (!e) return false; e.click(); return true; })()`);
    if (hit) return;
    await sleep(250);
  }
  throw new Error(`nothing to click: ${text}\n${(await evalJs("document.body.innerText"))?.slice(0, 1500)}`);
};
const type = async (text) => { for (const ch of text) { await send("Input.insertText", { text: ch }); await sleep(55); } };
const enter = async () => {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
  await send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
};

// The demo, in NeuralGTR Desktop (the bridge is a stand-in, desktop-stand-in.js): the download page, the first run
// getting a local model, a question about a lease to that model, then a short Code session.
const demo = async () => {
  await setup(1280, 800, "dark", 1);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "desktop-stand-in.js"), "utf8") });
  await record("demo", [
    {
      ready: async () => { await send("Page.navigate", { url: `${app}/download` }); await sleep(5000); },
      act: async () => { await sleep(1800); await evalJs(`window.scrollBy({ top: 260, behavior: "smooth" }); true`); await sleep(1800); },
      hold: 0.6,
    },
    {
      ready: async () => {
        await send("Page.navigate", { url: `${app}/app` });
        await sleep(2500);
        await evalJs(`localStorage.clear();
          localStorage.setItem("neuralgtr.conversations.v1", ${JSON.stringify(JSON.stringify(convs.slice(1)))});
          localStorage.setItem("neuralgtr.settings.v1", ${JSON.stringify(JSON.stringify(settings))});
          localStorage.setItem("neuralgtr.signupNudge", "0"); true`);
        await send("Page.reload");
        await sleep(6000);
      },
      act: async () => {
        await sleep(1500);
        await click("On this computer");
        await sleep(6500);
        const input = await send("Runtime.evaluate", { expression: `[...document.querySelectorAll('input[type=file]')].find((e) => e.accept.includes(".pdf"))` });
        await send("DOM.setFileInputFiles", { files: [leaseFile], objectId: input.result.result.objectId });
        await sleep(1200);
        await evalJs(`document.querySelector("textarea")?.focus(); true`);
        await type(question);
        await sleep(500);
        await enter();
        await sleep(700 + reply.split(" ").length * 50 + 2500);
      },
      hold: 1.5,
    },
    {
      ready: async () => { await send("Page.navigate", { url: `${app}/app/code` }); await sleep(6000); },
      act: async () => {
        await sleep(1000);
        await click("New session");
        await sleep(1200);
        await evalJs(`document.querySelector("textarea")?.focus(); true`);
        await type(task);
        await sleep(400);
        await enter();
        await sleep(9000);
      },
      hold: 3,
    },
  ]);
};

// The website's screenshots (docs/product/web.md#readme-images): the desktop app (its bridge is the stand-in, with the
// local model already running) at 1600 x 1000 in each theme, and the browser app at phone width.
const siteOut = path.join(root, "web/public/site");
const siteShot = async (name) => {
  // No focus ring left from a click (the keyboard's, which the clicks above would otherwise show).
  await evalJs(`document.activeElement?.blur(); true`);
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(siteOut, `${name}.png`), Buffer.from(r.result.data, "base64"));
  console.log("saved", `web/public/site/${name}.png`);
};
const lease = { id: id(), title: "Ending the lease early", named: true, updatedAt: now - 0.1 * H, messages: [
  { id: id(), role: "user", content: question, createdAt: now - 0.11 * H,
    attachments: [{ id: id(), name: "Apartment lease.pdf", size: 412_000, kind: "pdf", text: fs.readFileSync(leaseFile, "utf8"), truncated: false }] },
  { id: id(), role: "assistant", content: reply, createdAt: now - 0.1 * H, stats: { tokens: 118, ms: 2900 } }] };
const site = async () => {
  const desktop = async () => [
    await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__standIn = { modelReady: true };" }),
    await send("Page.addScriptToEvaluateOnNewDocument", { source: fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "desktop-stand-in.js"), "utf8") }),
  ].map((r) => r.result.identifier);
  const store = async (chats, extra = "") => {
    await send("Page.navigate", { url: `${app}/app` });
    await sleep(2500);
    await evalJs(`localStorage.clear();
      localStorage.setItem("neuralgtr.conversations.v1", ${JSON.stringify(JSON.stringify(chats))});
      localStorage.setItem("neuralgtr.settings.v1", ${JSON.stringify(JSON.stringify(settings))});
      localStorage.setItem("neuralgtr.memory.v1", ${JSON.stringify(JSON.stringify(memories))});
      localStorage.setItem("neuralgtr.signupNudge", "0");
      localStorage.setItem("neuralgtr.welcome", "1"); ${extra} true`);
  };
  const esc = async () => {
    const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
    await send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    await sleep(600);
  };
  for (const scheme of ["light", "dark"]) {
    const bridge = await desktop();
    await setup(1440, 900, scheme, 1600 / 1440);
    await store([lease, ...convs]);
    await send("Page.navigate", { url: `${app}/app` });
    await sleep(6000);
    // The first run asks where chats should run: the local model, as the desktop app's first run suggests.
    await click("On this computer", 4000).catch(() => {});
    await sleep(3000);
    await openChart();
    await siteShot(`chat-${scheme}`);
    await click("Ending the lease early");
    await sleep(2500);
    await siteShot(`documents-${scheme}`);
    await click("Qwen3.5 9B", 3000).catch(() => click("Gemma"));
    await sleep(1500);
    await siteShot(`picker-${scheme}`);
    await esc();
    await click("Settings");
    await sleep(1500);
    await click("Models");
    await sleep(1500);
    await siteShot(`models-${scheme}`);
    await click("Memory", 3000);
    await sleep(1500);
    await siteShot(`memory-${scheme}`);
    await send("Page.navigate", { url: `${app}/app/code` });
    await sleep(6000);
    await click("New session");
    await sleep(1200);
    await evalJs(`document.querySelector("textarea")?.focus(); true`);
    await send("Input.insertText", { text: task });
    await enter();
    await sleep(14000);
    // The inspector closed, so the session has the window.
    await evalJs(`document.querySelector('[aria-label="Close inspector"]')?.click(); true`);
    await sleep(1200);
    await siteShot(`code-${scheme}`);
    // The browser app (no desktop bridge, so a hosted model) at phone width, with the answer about the lease.
    for (const identifier of bridge) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await send("Page.navigate", { url: `${app}/app` });
    await sleep(6000);
    await evalJs(`[...document.querySelectorAll("button[aria-label]")].find((b) => /sidebar|menu|chats/i.test(b.getAttribute("aria-label")))?.click(); true`);
    await sleep(1200);
    await click("Ending the lease early");
    await sleep(2500);
    await siteShot(`phone-${scheme}`);
  }
};

await send("Page.enable");
await send("DOM.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: fakeFetch });
fs.mkdirSync(out, { recursive: true });
if (only === "site") await site();
else if (only !== "demo") { const desk = 2000 / 1440; await setup(1440, 900, "dark", desk); await open(convs); await openChart(); await shot("app-chat-dark"); }
if (only !== "shot" && only !== "site") await demo();
ws.close();
await new Promise((r) => { proc.once("exit", r); proc.kill(); });
fs.rmSync(profile, { recursive: true, force: true });
