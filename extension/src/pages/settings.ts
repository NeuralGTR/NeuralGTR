/**
 * The extension's settings, opened in a tab from the side panel's menu (More → Settings): on or paused, your
 * account and server, who is using the browser, the language and theme, the side-panel chat, sites, your computers
 * (Local Anywhere), the desktop app and ngtr, and the chats kept here. The toolbar button itself opens the side panel.
 * What it saves lives in chrome.storage.local (preferences.ts), so the panel and the service worker follow at once.
 */

import { backupJson, downloadFile } from "@/lib/chat/chat-export";
import type { ModelInfo } from "@/lib/chat/api-client";
import type { LanguageChoice } from "@/lib/i18n/language-choice";
import { chooseModel, isMissing } from "@/lib/models/model-choice";
import { loadTheme, saveTheme, applyTheme, type Theme } from "@/lib/theme";
import { LOCALE_NAMES, LOCALES } from "@/messages/locales";

import { type Account, answersAsNeuralgtr, askServerAccess, cleanServer, hasServerAccess, loadAccount, serverSession, setServer, signIn, signOut } from "../account";
import type { PageRequest } from "../background";
import { asConversations, CHATS_KEY, savedChats } from "../chats";
import { COMPUTERS_CHANGED, useComputersHere } from "../computers";
import { forgetComputer, joinComputer, readLink } from "@/lib/pairing/anywhere-client";
import { keptComputers } from "@/lib/pairing/anywhere-store";
import { fillText } from "./text";
import { fillIcons, setIcon } from "./icons";
import { formatter, translator } from "@/lib/i18n/core";
import { listModels, missingLabel, MODEL_KEY, modelLabel, savedModel } from "../models";
import { DEFAULT_PREFERENCES, loadPreferences, onPreferences, type Preferences, savePreferences, startPage, useLanguage } from "../preferences";

// The theme and the language, before the page shows any words.
await startPage();

const say = translator("extension");
const sayAnywhere = translator("anywhere");

useComputersHere();

interface Status {
  version: string;
  paused: boolean;
  askEvery: boolean;
  askNewSites: boolean;
  accountLink: boolean;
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
  $("state").textContent = s.paused ? say("settings.paused") : s.running ? say("settings.working") : say("settings.on");
  $("state").className = `pill ${s.paused ? "off" : "on"}`;
  setIcon($("pause"), s.paused ? "play" : "pause");
  $("pause").title = s.paused ? say("settings.letNeuralgtrUseTheBrowser") : say("settings.pauseStopWhatNeuralgtrIs");
  $("pause").setAttribute("aria-label", $("pause").title);
  $("version").textContent = say("settings.version", { version: s.version });
  const a = await loadAccount();
  renderAccount(a);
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
          ? row(say("settings.neuralgtrAt", { value: host(origin) }), { dot: true, on: true, action: [say("settings.disconnect"), () => void ask({ type: "forget-app", origin }).then(render)] })
          : row(say("settings.neuralgtrAtSignedIn", { value: host(origin) }), { dot: true, on: true }),
      ),
      ...s.links.map((l) => row(l.name, { dot: true, on: l.connected, action: [say("settings.forget"), () => void ask({ type: "forget-link", id: l.id }).then(render)] })),
    ],
    say("settings.noneConnected"),
  );
  list(
    $("allowed"),
    s.allowed.map((site) => row(host(site), { action: [say("settings.computerRemove"), () => void ask({ type: "forget-site", site }).then(render)] })),
    say("settings.noneSitesYouAllowWhen"),
  );
  await renderComputers();
  ($("ask-every") as HTMLInputElement).checked = s.askEvery;
  ($("ask-new-sites") as HTMLInputElement).checked = s.askNewSites;
  $<HTMLInputElement>("account-link").checked = s.accountLink;
  list(
    $("blocked"),
    s.blocked.map((b) => row(b, { action: [say("settings.computerRemove"), () => void ask({ type: "block", entry: b, on: false }).then(render)] })),
    say("settings.noneBlocked"),
  );
  renderPreferences(await loadPreferences());
  await renderModels();
  const chats = (await savedChats()).length;
  $("export-hint").textContent = say("settings.exportHint", { count: chats });
  $<HTMLButtonElement>("export-chats").disabled = !chats;
  const open = (await chrome.commands.getAll()).find((c) => c.name === "_execute_action")?.shortcut;
  $("shortcut").textContent = open ? say("settings.shortcutIs", { keys: open }) : say("settings.shortcutNone");
}

// ---------- the account and the server ----------

/** The server and session shown now: a click must ask Chrome for access before anything else is awaited. */
let account: Account = await loadAccount();
let accountBusy = false;

function renderAccount(a: Account) {
  account = a;
  $("sign-in").hidden = !!a.user;
  $("sign-out").hidden = !a.user;
  for (const id of ["sign-in", "sign-out"]) $<HTMLButtonElement>(id).disabled = accountBusy;
  const input = $<HTMLInputElement>("server");
  if (document.activeElement !== input) input.value = a.server;
}

/** Runs one account change at a time and says how it went; `work` returns the good news, or throws why not. */
async function accountChange(work: () => Promise<string>) {
  if (accountBusy) return;
  accountBusy = true;
  renderAccount(account);
  const msg = $("account-msg");
  msg.className = "small muted";
  msg.textContent = say("settings.connecting");
  try {
    msg.textContent = await work();
    msg.className = "small note";
  } catch (e) {
    msg.className = "small error";
    msg.textContent = e instanceof TypeError || (e instanceof Error && e.name === "TimeoutError") ? say("panel.couldnTReach", { server: host(account.server) }) : e instanceof Error ? e.message : String(e);
  } finally {
    accountBusy = false;
    await render();
  }
}

$("sign-in").addEventListener("click", () => {
  const { server } = account;
  void accountChange(async () => {
    if (!(await askServerAccess(server))) throw new Error(say("panel.chromeDidnTLetThe", { value: host(server) }));
    const s = await serverSession(await loadAccount(), AbortSignal.timeout(10_000));
    if (s.mode === "off") return say("connection.thisNeuralgtrDoesnTUse");
    await signIn(server);
    return "";
  });
});
$("sign-out").addEventListener("click", () => void accountChange(async () => (await signOut(), "")));
$("server-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("server");
  const server = cleanServer(input.value);
  void accountChange(async () => {
    if (!server) throw new Error(say("panel.thatIsnTAWeb"));
    if (!(await askServerAccess(server))) throw new Error(say("panel.chromeDidnTLetThe", { value: host(server) }));
    if (!(await answersAsNeuralgtr(server))) throw new Error(say("panel.didnTAnswerAsNeuralgtr", { value: host(server) }));
    await setServer(server);
    input.value = server;
    return say("connection.connectedTo", { host: host(server) });
  });
});

// ---------- preferences ----------

/** Puts a saved value in its control, unless the person is in the middle of changing it. */
function show(id: string, value: string) {
  const c = $<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(id);
  if (document.activeElement !== c || c instanceof HTMLSelectElement) c.value = value;
}

const temperatureText = (n: number) => formatter().number(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function renderPreferences(p: Preferences) {
  const language = $<HTMLSelectElement>("language");
  language.replaceChildren(el("option", { value: "auto" }, say("settings.automatic")), ...LOCALES.map((l) => el("option", { value: l, lang: l }, LOCALE_NAMES[l])));
  show("language", p.language);
  show("theme", loadTheme());
  $("mod-enter").textContent = /Mac/.test(navigator.userAgent) ? say("settings.cmdEnter") : say("settings.ctrlEnter");
  show("send-key", p.sendKey);
  $<HTMLInputElement>("use-tab").checked = p.useTab;
  show("system-prompt", p.systemPrompt);
  show("temperature", String(p.temperature));
  $("temperature-value").textContent = temperatureText(p.temperature);
  show("max-tokens", String(p.maxTokens));
}

/** Saves what a control holds when it changes. */
function saves<T extends HTMLElement>(id: string, event: "change" | "input", read: (c: T) => Partial<Preferences>) {
  $(id).addEventListener(event, (e) => void savePreferences(read(e.currentTarget as T)));
}
saves<HTMLSelectElement>("language", "change", (c) => ({ language: c.value as LanguageChoice }));
saves<HTMLSelectElement>("send-key", "change", (c) => ({ sendKey: c.value as Preferences["sendKey"] }));
saves<HTMLInputElement>("use-tab", "change", (c) => ({ useTab: c.checked }));
// As it's typed: a tab closed while the box still has the focus keeps the words.
saves<HTMLTextAreaElement>("system-prompt", "input", (c) => ({ systemPrompt: c.value }));
saves<HTMLInputElement>("temperature", "input", (c) => ({ temperature: Number(c.value) }));
$("max-tokens").addEventListener("change", async (e) => {
  const c = e.currentTarget as HTMLInputElement;
  const n = Number(c.value);
  if (c.value.trim() && Number.isFinite(n)) await savePreferences({ maxTokens: n });
  // What was kept: a number out of range becomes the nearest limit.
  c.value = String((await loadPreferences()).maxTokens);
});
$("theme").addEventListener("change", (e) => {
  saveTheme((e.currentTarget as HTMLSelectElement).value as Theme);
  applyTheme(loadTheme());
});
$("shortcut-change").addEventListener("click", () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));
$("account-link").addEventListener("change", (e) => void ask({ type: "account-link", on: (e.currentTarget as HTMLInputElement).checked }));

// ---------- the default model ----------

type Models = { status: "loading" } | { status: "ready"; list: ModelInfo[] } | { status: "failed"; error: string };
let models: Models = { status: "loading" };
let modelsAttempt = 0;

async function loadModels() {
  const at = ++modelsAttempt;
  models = { status: "loading" };
  let next: Models;
  try {
    const a = await loadAccount();
    if (!(await hasServerAccess(a.server))) throw new Error(say("settings.modelNeedsAccess"));
    next = { status: "ready", list: await listModels(a) };
  } catch (e) {
    next = { status: "failed", error: e instanceof Error && !(e instanceof TypeError) && e.name !== "TimeoutError" ? e.message : say("panel.theModelsDidnTLoad") };
  }
  if (at !== modelsAttempt) return; // the server or the account changed meanwhile
  models = next;
  await renderModels();
}

async function renderModels() {
  const saved = await savedModel();
  const select = $<HTMLSelectElement>("model");
  const m = models;
  select.disabled = m.status !== "ready";
  $("model-hint").textContent = m.status === "failed" ? m.error : say("settings.modelHint");
  if (m.status !== "ready") return select.replaceChildren(el("option", {}, m.status === "loading" ? say("panel.loading") : say("panel.noModels")));
  select.replaceChildren(...m.list.map((x) => el("option", { value: x.id }, modelLabel(x))));
  const chosen = chooseModel(m.list, saved, true);
  if (isMissing(m.list, chosen)) select.append(el("option", { value: chosen }, missingLabel(chosen)));
  select.value = chosen;
}
$("model").addEventListener("change", (e) => void chrome.storage.local.set({ [MODEL_KEY]: (e.currentTarget as HTMLSelectElement).value }));

// ---------- the chats kept here, and starting over ----------

/** A button that asks once more in its place before it does something that can't be undone. */
function confirmButton(id: string, label: () => string, work: () => Promise<unknown>): () => void {
  const box = $(id);
  const button = (text: string, className: string, onClick: () => void) => {
    const b = el("button", { type: "button", className }, text);
    b.addEventListener("click", onClick);
    return b;
  };
  const rest = () => box.replaceChildren(button(`${label()}…`, "", sure));
  const sure = () => {
    const cancel = button(say("panel.cancel"), "", rest);
    box.replaceChildren(cancel, button(label(), "danger", () => void work().then(rest)));
    cancel.focus();
  };
  rest();
  return rest;
}
const confirms = [
  confirmButton("delete-chats", () => say("settings.deleteChatsButton"), () => chrome.storage.local.set({ [CHATS_KEY]: [] })),
  confirmButton("reset", () => say("settings.resetButton"), async () => {
    await savePreferences(DEFAULT_PREFERENCES);
    saveTheme("system");
    applyTheme("system");
    await render();
  }),
];
$("export-chats").addEventListener("click", async () => {
  downloadFile(`neuralgtr-chrome-chats-${new Date().toISOString().slice(0, 10)}.json`, backupJson(asConversations(await savedChats())), "application/json");
});

/** The computers whose models the side panel can use (Local Anywhere). */
async function renderComputers() {
  const kept = await keptComputers().catch(() => []);
  list(
    $("computers"),
    kept.map((c) =>
      row(say("settings.computerModels", { name: c.name, count: c.models.length }), {
        action: [
          say("settings.computerRemove"),
          () =>
            void forgetComputer(c.id)
              .then(() => chrome.storage.local.set({ [COMPUTERS_CHANGED]: Date.now() }))
              .then(render),
        ],
      }),
    ),
    say("settings.noComputers"),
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
  msg.textContent = r.error ?? say("settings.connectedNow");
  if (!r.error) input.value = "";
  await render();
});

$("computer-link").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("computer-url");
  const msg = $("computer-msg");
  if (!input.value.trim()) return;
  try {
    const { offer, site } = readLink(input.value);
    // Chrome asks only in answer to the click, so before any other await. Already allowed: no question.
    await askServerAccess(site);
    msg.className = "muted";
    msg.textContent = say("settings.connecting");
    const c = await joinComputer(offer, null, () => undefined, site);
    await chrome.storage.local.set({ [COMPUTERS_CHANGED]: Date.now() });
    msg.className = "note";
    msg.textContent = sayAnywhere("computers.joined", { name: c.name, count: c.models.length });
    input.value = "";
  } catch (err) {
    msg.className = "error";
    msg.textContent = err instanceof Error ? err.message : String(err);
  }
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

// Changed here, in the side panel or by the service worker: the page shows it.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.server || changes.token || changes[COMPUTERS_CHANGED]) void loadModels();
  void render();
});
onPreferences((now, before) => {
  if (now.language === before.language) return;
  void useLanguage(now.language).then(() => {
    fillText();
    for (const rest of confirms) rest();
    // What an earlier action said is in the language before.
    for (const id of ["account-msg", "pair-msg", "computer-msg"]) $(id).textContent = "";
    return render();
  });
});

chrome.permissions.onAdded.addListener(() => void loadModels());

void render();
void loadModels();
