/**
 * The extension's settings, opened in a tab from the side panel's menu (More → Settings): on or paused, who is
 * using the browser, sites, and the desktop app and ngtr. The toolbar button itself opens the side panel.
 */

import { loadAccount } from "../account";
import type { PageRequest } from "../background";
import { fillIcons, setIcon } from "./icons";

interface Status {
  version: string;
  paused: boolean;
  askEvery: boolean;
  askNewSites: boolean;
  apps: string[];
  pages: string[];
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
    s.callers.map((c) => row(`${c.client} · ${c.from.startsWith("http") ? host(c.from) : c.from}`, { dot: true, on: true })),
    "Nothing is using it right now.",
  );
  $("tabs").textContent = s.tabs.length ? `${s.tabs.length} tab${s.tabs.length === 1 ? "" : "s"} in the NeuralGTR group${s.running ? ` · working…` : ""}` : "NeuralGTR only uses tabs in its own tab group.";

  list(
    $("links"),
    [
      // The signed-in server is connected while you're signed in to it; pages connected before can be disconnected.
      ...s.pages.map((origin) =>
        s.apps.includes(origin)
          ? row(`NeuralGTR at ${host(origin)}`, { dot: true, on: true, action: ["Disconnect", () => void ask({ type: "forget-app", origin }).then(render)] })
          : row(`NeuralGTR at ${host(origin)} (signed in)`, { dot: true, on: true }),
      ),
      ...s.links.map((l) => row(l.name, { dot: true, on: l.connected, action: ["Forget", () => void ask({ type: "forget-link", id: l.id }).then(render)] })),
    ],
    "None connected.",
  );
  list(
    $("allowed"),
    s.allowed.map((site) => row(host(site), { action: ["Remove", () => void ask({ type: "forget-site", site }).then(render)] })),
    "None. Sites you allow when NeuralGTR asks show here.",
  );
  ($("ask-every") as HTMLInputElement).checked = s.askEvery;
  ($("ask-new-sites") as HTMLInputElement).checked = s.askNewSites;
  list(
    $("blocked"),
    s.blocked.map((b) => row(b, { action: ["Remove", () => void ask({ type: "block", entry: b, on: false }).then(render)] })),
    "None.",
  );
}

fillIcons();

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
$("ask-new-sites").addEventListener("change", (e) => void ask({ type: "ask-new-sites", on: (e.target as HTMLInputElement).checked }));

$("block").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("block-entry");
  if (await ask<boolean>({ type: "block", entry: input.value, on: true })) input.value = "";
  await render();
});

void render();
