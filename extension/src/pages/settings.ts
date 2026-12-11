/**
 * The extension's settings, opened in a tab from the side panel's menu (More → Settings): on or paused, who is
 * using the browser, sites, and the desktop app and ngtr. The toolbar button itself opens the side panel.
 */

import { loadAccount } from "../account";
import type { PageRequest } from "../background";
import { fillText } from "./text";
import { fillIcons, setIcon } from "./icons";
import { translator } from "@/lib/i18n/core";
import { browserLocale } from "@/lib/i18n/locale";

const say = translator("extension", browserLocale());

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
  $("pause").title = s.paused ? say("settings.letNeuralgtrUseTheBrowser") : say("settings.pauseStopWhatNeuralgtrIs");
  $("pause").setAttribute("aria-label", $("pause").title);
  $("version").textContent = say("settings.version", { version: s.version });
  const a = await loadAccount();
  $("account").textContent = a.user ? say("settings.signedInAs", { email: a.user.email, value: host(a.server) }) : say("settings.chatsWithYourNeuralgtrAt", { value: host(a.server) });

  list(
    $("callers"),
    s.callers.map((c) => row(`${c.client} · ${c.from.startsWith("http") ? host(c.from) : c.from}`, { dot: true, on: true })),
    say("settings.nothingIsUsingItRight"),
  );
  $("tabs").textContent = s.tabs.length ? say("settings.tabInTheNeuralgtrGroup", { count: s.tabs.length, working: s.running ? "yes" : "no" }) : say("settings.neuralgtrOnlyUsesTabsIn");

  list(
    $("links"),
    [
      // The signed-in server is connected while you're signed in to it; pages connected before can be disconnected.
      ...s.pages.map((origin) =>
        s.apps.includes(origin)
          ? row(say("settings.neuralgtrAt", { value: host(origin) }), { dot: true, on: true, action: ["Disconnect", () => void ask({ type: "forget-app", origin }).then(render)] })
          : row(say("settings.neuralgtrAtSignedIn", { value: host(origin) }), { dot: true, on: true }),
      ),
      ...s.links.map((l) => row(l.name, { dot: true, on: l.connected, action: ["Forget", () => void ask({ type: "forget-link", id: l.id }).then(render)] })),
    ],
    say("settings.noneConnected"),
  );
  list(
    $("allowed"),
    s.allowed.map((site) => row(host(site), { action: ["Remove", () => void ask({ type: "forget-site", site }).then(render)] })),
    say("settings.noneSitesYouAllowWhen"),
  );
  ($("ask-every") as HTMLInputElement).checked = s.askEvery;
  ($("ask-new-sites") as HTMLInputElement).checked = s.askNewSites;
  list(
    $("blocked"),
    s.blocked.map((b) => row(b, { action: ["Remove", () => void ask({ type: "block", entry: b, on: false }).then(render)] })),
    "None.",
  );
}

fillText();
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
  msg.textContent = say("settings.connecting");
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
