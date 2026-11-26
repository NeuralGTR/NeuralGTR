/**
 * The extension's button: open the side-panel chat, on or paused, this page, who is connected, sites, and (under
 * Advanced) the desktop app and ngtr. Opened in a tab (`?page=1`, the panel's Sites and connections) it's the same page.
 */

import { loadAccount } from "../account";
import type { PageRequest } from "../background";
import { refusal } from "../policy";
import { fillIcons, setIcon } from "./icons";

interface Status {
  version: string;
  ownOrigins: string[];
  paused: boolean;
  askEvery: boolean;
  apps: string[];
  links: { id: string; name: string; connected: boolean }[];
  callers: { client: string; from: string }[];
  allowed: string[];
  blocked: string[];
  tabs: { id: number; title?: string; url?: string }[];
  running: number;
}

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.getElementById(s) as T;
const ask = <T>(m: PageRequest) => chrome.runtime.sendMessage(m) as Promise<T>;
const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {}, ...kids: (Node | string)[]) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

function row(label: string, opts: { dot?: boolean; on?: boolean; action?: [string, () => void] } = {}) {
  const r = el("li");
  if (opts.dot) r.append(el("span", { className: `dot${opts.on ? " on" : ""}` }));
  r.append(el("span", { className: "grow", title: label }, label));
  if (opts.action) {
    const b = el("button", { className: "link remove", type: "button" }, opts.action[0]);
    b.addEventListener("click", opts.action[1]);
    r.append(b);
  }
  return r;
}

const list = (ul: HTMLElement, items: HTMLElement[], empty: string) => ul.replaceChildren(...(items.length ? items : [el("li", { className: "empty-row" }, empty)]));

async function render() {
  const s = await ask<Status>({ type: "status" });
  $("state").textContent = s.paused ? "Paused" : s.running ? "Working" : "On";
  $("state").className = `pill ${s.paused ? "off" : "on"}`;
  setIcon($("pause"), s.paused ? "play" : "pause");
  $("pause").title = s.paused ? "Let NeuralGTR use the browser again" : "Pause: stop what NeuralGTR is doing and refuse new actions";
  $("pause").setAttribute("aria-label", $("pause").title);
  $("version").textContent = `Version ${s.version}`;
  const a = await loadAccount();
  $("account").textContent = a.user ? `Signed in as ${a.user.email} · ${host(a.server)}` : `Chats with your NeuralGTR at ${host(a.server)}`;

  list(
    $("callers"),
    s.callers.map((c) => row(`${c.client} — ${c.from.startsWith("http") ? host(c.from) : c.from}`, { dot: true, on: true })),
    "Nothing is using it right now.",
  );
  $("tabs").textContent = s.tabs.length ? `${s.tabs.length} tab${s.tabs.length === 1 ? "" : "s"} in the NeuralGTR group${s.running ? ` · working…` : ""}` : "NeuralGTR only uses tabs in its own tab group.";

  list(
    $("links"),
    s.links.map((l) => row(l.name, { dot: true, on: l.connected, action: ["Forget", () => void ask({ type: "forget-link", id: l.id }).then(render)] })),
    "None connected.",
  );
  list(
    $("allowed"),
    s.allowed.map((site) => row(host(site), { action: ["Remove", () => void ask({ type: "forget-site", site }).then(render)] })),
    "No site allowed for good yet: NeuralGTR asks on each new site.",
  );
  ($("ask-every") as HTMLInputElement).checked = s.askEvery;
  list(
    $("blocked"),
    s.blocked.map((b) => row(b, { action: ["Remove", () => void ask({ type: "block", entry: b, on: false }).then(render)] })),
    "None.",
  );
  await renderPage(s);
}

/** The tab the popup was opened on: a NeuralGTR page to connect, or a page to share with NeuralGTR. */
async function renderPage(s: Status) {
  const box = $("page");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url ?? "";
  let origin = "";
  try {
    origin = new URL(url).origin;
  } catch {
    /* not a web page */
  }
  box.replaceChildren(el("h2", {}, "This tab"));
  box.hidden = false;
  // In a tab of its own (Sites and connections), "this tab" would be this page.
  if (new URLSearchParams(location.search).has("page") || !tab?.id || !/^https?:/.test(url)) {
    box.hidden = true;
    return;
  }
  if (s.apps.includes(origin)) {
    const b = el("button", { type: "button" }, "Disconnect");
    b.addEventListener("click", () => void ask({ type: "forget-app", origin }).then(render));
    box.append(el("div", { className: "row" }, el("span", { className: "dot on" }), el("span", { className: "grow" }, `NeuralGTR at ${host(origin)} is connected`), b));
    return;
  }
  // activeTab (the popup was opened on this tab) lets the popup look for NeuralGTR's marker on it.
  const marker = await chrome.scripting
    .executeScript({ target: { tabId: tab.id }, func: () => document.querySelector('meta[name="neuralgtr"]')?.getAttribute("content") ?? null })
    .then((r) => r[0]?.result as string | null)
    .catch(() => null);
  if (marker) {
    const b = el("button", { className: "primary", type: "button" }, "Connect");
    const msg = el("p", { className: "muted" }, `Lets chats on ${host(origin)} use this browser. Only connect the address where you use NeuralGTR.`);
    b.addEventListener("click", () => void connectPage(tab.id!, origin, msg));
    box.append(el("div", { className: "row" }, el("span", { className: "grow" }, `NeuralGTR at ${host(origin)}`), b), msg);
    return;
  }
  const why = refusal(url, { apps: s.ownOrigins, blocked: s.blocked });
  if (why) {
    box.append(el("p", { className: "muted" }, why));
    return;
  }
  if (s.tabs.some((t) => t.id === tab.id)) {
    box.append(el("p", { className: "muted" }, `NeuralGTR can use this tab (${host(url)}).`));
    return;
  }
  const b = el("button", { type: "button" }, "Share");
  b.title = "Put this tab in the NeuralGTR group, so NeuralGTR can use it (it still asks before the first action on the site)";
  b.addEventListener("click", () => void ask({ type: "share-tab", tabId: tab.id! }).then(render));
  box.append(el("div", { className: "row" }, el("span", { className: "grow" }, host(url)), b));
}

// Opening the side panel needs the click itself (Chrome's rule), so nothing is awaited before it: the window is
// looked up when the popup opens.
let windowId: number | undefined;
void chrome.windows.getCurrent().then((w) => (windowId = w.id));
$("open-chat").addEventListener("click", () => {
  if (windowId === undefined) return;
  void chrome.sidePanel.open({ windowId }).then(() => window.close());
});
if (new URLSearchParams(location.search).has("page")) {
  document.body.classList.add("page");
  $("open-chat").parentElement!.hidden = true;
  ($("sites-fold") as HTMLDetailsElement).open = true;
  ($("advanced-fold") as HTMLDetailsElement).open = true;
}
fillIcons();

async function connectPage(tabId: number, origin: string, msg: HTMLElement) {
  // Asked first, in the click itself (Chrome needs the user's gesture for it).
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
  if (!granted) {
    msg.textContent = "Chrome didn't give the extension access to that page, so it can't connect.";
    msg.className = "error";
    return;
  }
  await ask({ type: "app-paired", origin });
  // The bridge runs on the page's next load by itself; start it now so the open page connects at once.
  await chrome.scripting.executeScript({ target: { tabId }, files: ["bridge.js"] }).catch(() => undefined);
  await render();
}

$("pause").addEventListener("click", async () => {
  const s = await ask<Status>({ type: "status" });
  await ask({ type: "pause", paused: !s.paused });
  await render();
});

$("pair").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("code");
  const msg = $("pair-msg");
  const code = input.value.trim();
  if (!code) return;
  msg.className = "muted";
  msg.textContent = "Connecting…";
  const r = await ask<{ error: string | null }>({ type: "pair-app", code });
  msg.className = r.error ? "error" : "note";
  msg.textContent = r.error ?? "Connected.";
  if (!r.error) input.value = "";
  await render();
});

$("ask-every").addEventListener("change", (e) => void ask({ type: "ask-every", on: (e.target as HTMLInputElement).checked }));

$("block").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("block-entry");
  if (await ask<boolean>({ type: "block", entry: input.value, on: true })) input.value = "";
  await render();
});

void render();
