/**
 * The side-panel chat (docs/product/browser-extension.md#the-side-panel-chat): NeuralGTR beside the page you're on.
 * It signs in to your NeuralGTR server (account.ts), streams replies from its chat API with the browser tools, and
 * runs the tools through the service worker like any other caller, so the same rules apply: only tabs in the
 * NeuralGTR group, the per-site question, the block list and pausing.
 *
 * This file is the driver: panel-machine.ts holds the lifecycles; here are the fetches, the port, timers and DOM.
 * Chats are kept in this browser only (chrome.storage.local), never in the account's chat history.
 */

import type { ModelInfo } from "@/lib/chat/api-client";
import { readReply } from "@/lib/chat/sse";
import { errorText } from "@/lib/chat/api-errors";
import { MAX_IMAGE_SIDE } from "@/lib/chat/attachment-content";
import { markModelActive, modelWarm } from "@/lib/chat/wait-status";
import { BROWSER_PROTOCOL, BROWSER_PROMPT, describeBrowserCall, type FromExtension, type ToExtension, USER_BROWSER_TOOLS } from "@/lib/browser/tools";
import { identityBlock } from "@/lib/models/identity";
import { productsBlock } from "@/lib/models/products";
import { chooseModel, isMissing } from "@/lib/models/model-choice";
import { modelTitle } from "@/lib/models/model-strengths";
import { repairToolCall } from "@/lib/tools/repair";
import { contextMessages } from "@/lib/agent/handoff";
import { canMake, payloadOf, transition as handoffTransition, type TerminalHandoffEvent, type TerminalHandoffState } from "@/lib/agent/terminal-handoff-machine";

import { anywhereModel } from "@/lib/models/anywhere";
import { anywhereRequest } from "@/lib/pairing/anywhere-client";

import { answersAsNeuralgtr, askServerAccess, authHeaders, cleanServer, hasServerAccess, loadAccount, serverSession, setServer, signIn, signOut } from "../account";
import { COMPUTERS_CHANGED, useComputersHere } from "../computers";
import { type CheckAction, connectionChecks, foundServers, overall } from "../connection";
import { type Block, type Inline, parse } from "../markdown";
import {
  type AccountEvent,
  type AccountState,
  accountTransition,
  busy,
  canChat,
  canSend,
  type Chat,
  type ChatEvent,
  type ChatState,
  type Effect,
  type Item,
  MAX_IMAGES,
  needsVision,
  newChat,
  pickable,
  type RoundCall,
  type SharedTab,
  slimChat,
  startAccount,
  startPanel,
  transition,
  workingLabel,
} from "../panel-machine";
import type { PageRequest } from "../background";
import { fillText } from "./text";
import { fillIcons, setIcon } from "./icons";
import { formatter, translator } from "@/lib/i18n/core";
import { onPreferences, sendsMessage, startPage, useLanguage } from "../preferences";
import { chatMessages, CHATS_KEY, savedChats } from "../chats";
import { listModels, missingLabel, MODEL_KEY, modelLabel, savedModel } from "../models";

// The theme, the language and the chat's preferences, before the page shows any words.
let prefs = await startPage();

const say = translator("extension");

useComputersHere();

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = <T>(m: PageRequest) => chrome.runtime.sendMessage(m) as Promise<T>;
const uid = () => crypto.randomUUID();
const MAX_CHATS = 30;

// ---------- state ----------

let account: AccountState = startAccount("");
let chat: ChatState = startPanel(newChat(uid(), "", Date.now()));
let models: { status: "loading" } | { status: "ready"; list: ModelInfo[] } | { status: "failed"; error: string } = { status: "loading" };
let attempt = 0;
let accountAttempt = 1;
let replyAbort: AbortController | null = null;
let showHistory = false;
let useTab = prefs.useTab;
/** The model new chats start with: the last one picked, here or on the settings page. */
let defaultModel = await savedModel();
/** Images attached to the message being written (data URLs, scaled down). */
let images: string[] = [];

function dispatchAccount(ev: AccountEvent) {
  const before = account;
  account = accountTransition(account, ev);
  if (account === before) return;
  if (account.status === "ready" && before.status !== "ready") {
    gateError = null;
    void loadModels();
  }
  render();
}

function dispatch(ev: ChatEvent) {
  const next = transition(chat, ev);
  const wasBusy = busy(chat);
  chat = next.state;
  for (const e of next.effects) run(e);
  if (wasBusy && !busy(chat)) void saveChat(chat.chat);
  render();
}

// ---------- effects: the model request and the tools ----------

const toolQueue: Extract<Effect, { type: "run-tool" }>[] = [];
let toolRunning = false;

function run(e: Effect) {
  if (e.type === "request") void request(e.attempt);
  else {
    toolQueue.push(e);
    void drainTools();
  }
}

/** Browser actions run one after another, in the order the model asked for them. */
async function drainTools() {
  if (toolRunning) return;
  toolRunning = true;
  try {
    for (let e = toolQueue.shift(); e; e = toolQueue.shift()) {
      if (chat.status !== "replying" || chat.attempt !== e.attempt) continue;
      const r = await callTool(e.id, e.name, e.args);
      dispatch({ type: "tool-done", attempt: e.attempt, id: e.id, ok: r.ok, output: r.output, image: r.image, see: !!modelInfo()?.vision, now: Date.now() });
    }
  } finally {
    toolRunning = false;
  }
}

/**
 * The date only, never the clock: a system prompt that changes every minute makes every turn miss the model server's
 * prompt cache, and a model on the person's own computer then reads the whole prompt again (as lib/chat/context.ts).
 */
function systemPrompt(model: ModelInfo | string): string {
  const now = new Date();
  return [
    identityBlock(model, "chat", "extension"),
    // The browser tools go to every model that takes tools (request below).
    productsBlock({ here: "extension", browser: modelInfo()?.tools !== false }),
    `Today is ${now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })} where the user is.`,
    BROWSER_PROMPT,
    "You run in a side panel next to the user's browser tab. When they let you use the tab they're looking at, their message ends with its tab id, title and address: act on that tab unless they ask for another. If the note says you can't use that tab, tell them why in plain words and help another way. Keep replies short; the panel is narrow.",
    // The person's own instructions (Settings → Side-panel chat).
    prefs.systemPrompt.trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}

const modelInfo = (): ModelInfo | undefined => (models.status === "ready" ? models.list.find((m) => m.id === chat.chat.model) : undefined);

async function request(at: number) {
  if (chat.status !== "replying" || chat.attempt !== at) return;
  const a = await loadAccount();
  const model = chat.chat.model;
  const info = modelInfo();
  // Our own GPU answered: the next wait within a couple of minutes isn't a cold start (lib/chat/wait-status.ts).
  const answered = () => {
    if (!info?.provider) markModelActive();
  };
  const tools = info?.tools === false ? [] : USER_BROWSER_TOOLS;
  replyAbort?.abort();
  const ac = new AbortController();
  replyAbort = ac;
  try {
    const body = JSON.stringify({
        model,
        messages: [{ role: "system", content: systemPrompt(info ?? model) }, ...chat.chat.messages],
        stream: true,
        stream_options: { include_usage: true },
        temperature: prefs.temperature,
        max_tokens: prefs.maxTokens,
        web_search: false,
        read_links: false,
        ...(tools.length ? { tools } : {}),
    });
    // A model on one of your computers answers there, end-to-end encrypted (Local Anywhere); the rest on the server.
    const res = anywhereModel(model)
      ? await anywhereRequest(model, "/api/chat", { method: "POST", body, signal: ac.signal })
      : await fetch(`${a.server}/api/chat`, { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json", ...authHeaders(a) }, signal: ac.signal, body });
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as { error?: unknown; signIn?: boolean };
      if (res.status === 401 && err.signIn) {
        await signOut();
        dispatchAccount({ type: "signed-out", error: errorText(err.error, say("panel.signInAgain")) });
      }
      return dispatch({ type: "failed", attempt: at, error: errorText(err.error, say("panel.theServerAnswered", { status: res.status })), now: Date.now() });
    }
    await readReply(res.body, {
      onDelta: (text) => {
        answered();
        dispatch({ type: "delta", attempt: at, text });
      },
      onReasoning: (text) => {
        answered();
        dispatch({ type: "reasoning", attempt: at, text });
      },
      onRestart: () => dispatch({ type: "restart", attempt: at }),
      onRetry: (note) => dispatch({ type: "retry", attempt: at, note }),
      onFinish: (reason, _usage, toolCalls) => {
        answered();
        const calls = toolCalls.map((c): RoundCall => {
          const r = repairToolCall(c, tools);
          if (!r.ok) return { id: c.id, name: c.name, json: c.arguments || "{}", label: c.name, error: r.error };
          return { id: c.id, name: r.name, json: r.json, label: describeBrowserCall(r.name, r.args), args: r.args };
        });
        dispatch({ type: "finished", attempt: at, calls, reason, now: Date.now() });
      },
    });
  } catch (e) {
    if (ac.signal.aborted) return;
    const msg = e instanceof TypeError ? say("panel.couldnTReachIsThe", { server: a.server }) : e instanceof Error ? e.message : String(e);
    dispatch({ type: "failed", attempt: at, error: msg, now: Date.now() });
  } finally {
    if (replyAbort === ac) replyAbort = null;
  }
}

// The service worker runs the tools: this page is one more caller on its own port.
let port: chrome.runtime.Port | null = null;
const pending = new Map<string, (r: { ok: boolean; output: string; image?: string }) => void>();

function toolPort(): chrome.runtime.Port {
  if (port) return port;
  const p = chrome.runtime.connect({ name: "neuralgtr-panel" });
  p.onMessage.addListener((m: FromExtension) => {
    if (m.type !== "result") return;
    pending.get(m.id)?.({ ok: m.ok, output: m.output, image: m.image });
    pending.delete(m.id);
  });
  p.onDisconnect.addListener(() => {
    port = null;
    for (const done of pending.values()) done({ ok: false, output: "The extension restarted while this ran. Try it again." });
    pending.clear();
  });
  p.postMessage({ type: "hello", protocol: BROWSER_PROTOCOL, client: "NeuralGTR for Chrome" } satisfies ToExtension);
  port = p;
  return p;
}

function callTool(id: string, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; output: string; image?: string }> {
  return new Promise((resolve) => {
    pending.set(id, resolve);
    toolPort().postMessage({ type: "call", id, tool: name, args, client: "NeuralGTR for Chrome" } as ToExtension);
  });
}

function stop() {
  replyAbort?.abort();
  toolQueue.length = 0;
  for (const id of pending.keys()) port?.postMessage({ type: "cancel", id } satisfies ToExtension);
  dispatch({ type: "stop", now: Date.now() });
}

// ---------- the tab beside the panel ----------

let current: chrome.tabs.Tab | null = null;
/** Why NeuralGTR can't use the tab beside the panel (its own app, a blocked site), or null. */
let tabRefused: string | null = null;
/** NeuralGTR servers in open tabs, offered on the connect screen (connection.ts). */
let found: string[] = [];

async function refreshTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  current = tab ?? null;
  const url = current?.url;
  tabRefused = isWeb(url) ? ((await ask<{ why: string | null }>({ type: "tab-check", url: url! }).catch(() => null))?.why ?? null) : null;
  if (current !== tab) return; // another tab came in meanwhile
  found = foundServers(await chrome.tabs.query({}).catch(() => []), account.server);
  renderTab();
  renderGate();
}
chrome.tabs.onActivated.addListener(() => void refreshTab());
chrome.tabs.onUpdated.addListener((_id, info) => (info.title || info.url || info.favIconUrl) && void refreshTab());
chrome.windows.onFocusChanged.addListener(() => void refreshTab());

const isWeb = (url?: string) => !!url && /^https?:/.test(url);
const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/**
 * Puts the tab in the NeuralGTR group, so NeuralGTR can use it, and the note for the model. A tab it can't use is
 * never dropped silently: the model is told which page it is and why, so it can say so instead of asking which page.
 */
async function shareCurrentTab(): Promise<{ note: string; tab: SharedTab } | null> {
  if (!useTab || !current?.id || !isWeb(current.url)) return null;
  const title = current.title || host(current.url!);
  const url = current.url!;
  const r = tabRefused ? { error: tabRefused } : await ask<{ ok?: boolean; error?: string }>({ type: "share-tab", tabId: current.id });
  if (r?.error) return { note: `\n\n(I'm looking at “${title}”, ${url}, but you can't use that tab: ${r.error})`, tab: { title, url, refused: r.error } };
  return { note: `\n\n(I'm looking at tab ${current.id}: “${title}”, ${url})`, tab: { title, url } };
}

// ---------- images attached to the next message ----------


async function imageDataUrl(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(say("panel.couldnTReadTheImage"));
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background in JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(say("panel.couldnTReadTheImage")));
    r.readAsDataURL(blob);
  });
}

let imageNote: string | null = null;

/** Adds pasted, dropped or picked files: images only, up to MAX_IMAGES; anything else is said, not dropped silently. */
async function addImages(files: Iterable<File>) {
  imageNote = null;
  for (const f of files) {
    if (!f.type.startsWith("image/")) {
      imageNote = say("panel.isnTAnImageThe", { value: f.name || say("panel.thatFile") });
      continue;
    }
    if (images.length >= MAX_IMAGES) {
      imageNote = say("panel.upToImagesAMessage", { count: MAX_IMAGES });
      break;
    }
    try {
      images = [...images, await imageDataUrl(f)];
    } catch {
      imageNote = say("panel.couldnTRead", { value: f.name || say("panel.theImage") });
    }
  }
  // With images, only models that read them are offered: switch if this one doesn't.
  pickVisionModel();
  render();
}

function pickVisionModel() {
  if (models.status !== "ready" || !needsVision(chat.chat, images.length)) return;
  const list = pickable(models.list, true);
  // One that can't be reached stays: another provider is the user's to pick.
  if (!list.length || list.some((m) => m.id === chat.chat.model) || isMissing(models.list, chat.chat.model)) return;
  dispatch({ type: "model", model: chooseModel(list, "", false) || list[0].id });
}

/** Why it can't send with images now, if it can't: no served model reads them. */
function visionProblem(): string | null {
  if (imageNote) return imageNote;
  if (models.status !== "ready" || !needsVision(chat.chat, images.length) || pickable(models.list, true).length) return null;
  return say("panel.noneOfYourModelsCan");
}

let shownImages: string[] | null = null;

function renderImages() {
  ($("attach-btn") as HTMLButtonElement).disabled = images.length >= MAX_IMAGES;
  if (images === shownImages) return;
  shownImages = images;
  const row = $("images");
  row.replaceChildren(
    ...images.map((src, i) => {
      const img = el("img", "thumb");
      img.src = src;
      img.alt = say("panel.image", { value: i + 1 });
      const del = el("button", "thumb-del", "");
      setIcon(del, "cross");
      del.type = "button";
      del.title = say("panel.removeThisImage");
      del.setAttribute("aria-label", say("panel.removeThisImage"));
      del.addEventListener("click", () => {
        images = images.filter((_, j) => j !== i);
        imageNote = null;
        render();
      });
      return el("span", "thumb-wrap", img, del);
    }),
  );
  row.hidden = !images.length;
}

$("attach-btn").addEventListener("click", () => $<HTMLInputElement>("file-input").click());
$<HTMLInputElement>("file-input").addEventListener("change", (e) => {
  const inp = e.target as HTMLInputElement;
  const files = [...(inp.files ?? [])];
  inp.value = "";
  void addImages(files);
});
document.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  e.preventDefault();
  void addImages(files);
});
const dock = document.querySelector<HTMLElement>(".dock")!;
dock.addEventListener("dragover", (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
  e.preventDefault();
  dock.classList.add("dropping");
});
dock.addEventListener("dragleave", () => dock.classList.remove("dropping"));
dock.addEventListener("drop", (e) => {
  dock.classList.remove("dropping");
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  void addImages([...e.dataTransfer.files]);
});

// The wait line moves on by the second ("Connecting…" → "Starting the GPU…") while a reply hasn't started.
setInterval(() => {
  if (busy(chat)) renderWorking();
}, 1000);

// ---------- account and models ----------

async function loadAccountState() {
  const a = await loadAccount();
  const at = ++accountAttempt;
  dispatchAccount({ type: "load", attempt: at, server: a.server });
  if (!(await hasServerAccess(a.server))) return dispatchAccount({ type: "loaded", attempt: at, access: false, mode: null, user: null });
  try {
    const s = await serverSession(a, AbortSignal.timeout(10_000));
    if (!s.user && a.token) await chrome.storage.local.set({ token: null, user: null });
    dispatchAccount({ type: "loaded", attempt: at, access: true, mode: s.mode, user: s.user });
  } catch (e) {
    dispatchAccount({ type: "load-failed", attempt: at, error: e instanceof Error && e.name !== "TimeoutError" && !(e instanceof TypeError) ? e.message : say("panel.couldnTReach", { server: a.server }) });
  }
}

/** The sign-in started from "Connect" (no access to the server yet), so the connect screen stays while it runs. */
let connecting = false;

/**
 * Connect or Sign in (the gate, or a guest's menu): access to the server first (inside the click), then the sign-in
 * window only where an account is needed; a server with accounts off or optional is ready as a guest straight away.
 */
async function startSignIn() {
  const guest = account.status === "ready" && !account.user && account.mode === "optional";
  if (account.status !== "signed-out" && account.status !== "unreachable" && !guest) return;
  connecting = account.status === "signed-out" && !account.access;
  gateError = null;
  const server = account.server;
  const at = account.attempt;
  const granted = await askServerAccess(server);
  dispatchAccount({ type: "sign-in", attempt: at });
  try {
    if (!granted) throw new Error(say("panel.chromeDidnTLetThe2", { value: host(server) }));
    const s = await serverSession(await loadAccount(), AbortSignal.timeout(10_000));
    if (!guest && s.mode !== "required") return dispatchAccount({ type: "signed-in", attempt: at, mode: s.mode, user: s.user });
    const user = await signIn(server);
    dispatchAccount({ type: "signed-in", attempt: at, mode: s.mode, user });
  } catch (e) {
    const error = e instanceof TypeError ? say("panel.couldnTReachIsNeuralgtr", { value: host(server) }) : e instanceof Error ? e.message : String(e);
    dispatchAccount({ type: "sign-in-failed", attempt: at, error });
    // A guest stays in the chat and hears it there; otherwise the connect screen is worked out again (access, a
    // server that doesn't answer) with the reason on it.
    if (guest) accountNote = error;
    else {
      gateError = error;
      void loadAccountState();
    }
  } finally {
    connecting = false;
    render();
  }
}

/** A guest's sign-in that didn't finish: said under the composer, since they stay in the chat. */
let accountNote: string | null = null;

async function loadModels() {
  models = { status: "loading" };
  render();
  const a = await loadAccount();
  try {
    const list = await listModels(a);
    models = { status: "ready", list };
    dispatch({ type: "model", model: chooseModel(list, chat.chat.model || defaultModel, !chat.chat.model) });
    pickVisionModel();
  } catch (e) {
    models = { status: "failed", error: e instanceof Error && e.name !== "TimeoutError" ? e.message : say("panel.theModelsDidnTLoad") };
    render();
  }
}

// ---------- chats kept in this browser ----------

/** A blank chat, on the default model while it is offered. */
const blankChat = () => newChat(uid(), models.status === "ready" && models.list.some((m) => m.id === defaultModel) ? defaultModel : chat.chat.model, Date.now());

async function saveChat(c: Chat) {
  if (!c.messages.length) return;
  // Images and screenshots stay out of storage (they're big); steps keep their text.
  const slim = slimChat(c);
  const rest = (await savedChats()).filter((x) => x.id !== c.id);
  await chrome.storage.local.set({ [CHATS_KEY]: [slim, ...rest].slice(0, MAX_CHATS) });
}

async function deleteChat(id: string) {
  await chrome.storage.local.set({ [CHATS_KEY]: (await savedChats()).filter((x) => x.id !== id) });
  if (chat.chat.id === id && !busy(chat)) dispatch({ type: "open", chat: blankChat() });
  void renderHistory();
}

// ---------- rendering ----------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...kids: (Node | string | null | false)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) if (k) e.append(k);
  return e;
}

function inlineNodes(parts: Inline[]): Node[] {
  return parts.map((p) => {
    switch (p.t) {
      case "text":
        return document.createTextNode(p.v);
      case "code":
        return el("code", "", p.v);
      case "b":
        return el("strong", "", ...inlineNodes(p.c));
      case "i":
        return el("em", "", ...inlineNodes(p.c));
      case "a": {
        const a = el("a", "", ...inlineNodes(p.c));
        a.href = p.href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        return a;
      }
    }
  });
}

function blockNodes(blocks: Block[]): Node[] {
  return blocks.map((b) => {
    switch (b.t) {
      case "p":
        return el("p", "", ...inlineNodes(b.c));
      case "h":
        return el(`h${b.level + 2}` as "h3", "", ...inlineNodes(b.c));
      case "code":
        return el("pre", "", el("code", "", b.v));
      case "ul":
      case "ol":
        return el(b.t, "", ...b.items.map((i) => el("li", "", ...inlineNodes(i))));
      case "quote":
        return el("blockquote", "", ...inlineNodes(b.c));
    }
  });
}

function itemNode(it: Item): HTMLElement {
  switch (it.kind) {
    case "user": {
      const li = el("li", "msg user");
      if (it.images?.length) {
        const row = el("div", "user-images");
        for (const src of it.images) {
          const img = el("img", "thumb");
          img.src = src;
          img.alt = say("panel.attachedImage");
          row.append(img);
        }
        li.append(row);
      }
      if (it.text) li.append(el("div", "bubble", it.text));
      if (it.tab) {
        const chip = el("span", it.tab.refused ? "on-tab refused" : "on-tab", el("span", "", ""), it.tab.title);
        setIcon(chip.firstChild as HTMLElement, it.tab.refused ? "lock" : "tab");
        chip.title = it.tab.refused ? `${it.tab.url}\n${it.tab.refused}` : it.tab.url;
        li.prepend(chip);
      }
      return li;
    }
    case "reply": {
      const li = el("li", "msg reply");
      if (it.reasoning.trim()) {
        const d = el("details", "thinking", el("summary", "", say("panel.thought")), el("p", "", it.reasoning.trim()));
        li.append(d);
      }
      li.append(el("div", "md", ...blockNodes(parse(it.text))));
      return li;
    }
    case "step": {
      const s = it.step;
      const icon = el("span", `step-icon ${s.status}`);
      setIcon(icon, s.status === "done" ? "check" : s.status === "running" ? "globe" : "cross");
      const label = s.status === "running" ? describeBrowserCall(s.name, s.args, true) : s.label;
      const row = el("summary", "", icon, el("span", "step-label", label));
      const d = el("details", `step ${s.status}`, row);
      if (s.output) d.append(el("pre", "step-out", s.output.length > 4000 ? `${s.output.slice(0, 4000)}\n…` : s.output));
      const li = el("li", "msg", d);
      if (s.image) {
        const img = el("img", "shot");
        img.src = s.image;
        img.alt = say("panel.screenshot");
        li.append(img);
      }
      return li;
    }
    case "note":
      return el("li", `note${it.error ? " bad" : ""}`, it.text);
  }
}

let lastItems: Item[] = [];

function renderLog() {
  const log = $("log");
  const items = chat.chat.items;
  // Items are immutable: only the ones that changed are rebuilt (the streaming reply, a finished step).
  const nodes = log.children;
  for (let i = 0; i < items.length; i++) {
    if (items[i] === lastItems[i] && nodes[i]) continue;
    const n = itemNode(items[i]);
    // A step the person opened stays open while it updates.
    const old = nodes[i] as HTMLElement | undefined;
    if (old?.querySelector("details[open]") && n.querySelector("details")) n.querySelector("details")!.open = true;
    if (old) old.replaceWith(n);
    else log.append(n);
  }
  while (log.children.length > items.length) log.lastElementChild!.remove();
  lastItems = items;
}

function renderTab() {
  const chip = $("tab-chip");
  chip.replaceChildren();
  const web = isWeb(current?.url);
  chip.hidden = !web;
  const note = $("tab-note");
  note.hidden = !(web && tabRefused);
  note.textContent = tabRefused ?? "";
  chip.classList.toggle("refused", !!(web && tabRefused));
  if (!web || !current) return;
  const icon = el("span", "fav");
  if (tabRefused) {
    setIcon(icon, "lock");
    chip.append(icon, el("span", "chip-label", current.title || host(current.url!)));
    chip.setAttribute("aria-pressed", "false");
    chip.title = tabRefused;
    return;
  }
  if (current.favIconUrl && /^https?:|^data:image\//.test(current.favIconUrl)) {
    const img = el("img");
    img.src = current.favIconUrl;
    img.alt = "";
    icon.append(img);
  } else setIcon(icon, "tab");
  chip.append(icon, el("span", "chip-label", current.title || host(current.url!)));
  chip.setAttribute("aria-pressed", String(useTab));
  chip.title = useTab ? say("panel.neuralgtrMayUseThisTab", { value: host(current.url!) }) : say("panel.clickToLetNeuralgtrUse");
}

function renderModels() {
  const select = $<HTMLSelectElement>("model");
  select.replaceChildren();
  if (models.status !== "ready") {
    select.append(el("option", "", models.status === "loading" ? say("panel.loading") : say("panel.noModels")));
    select.disabled = true;
    return;
  }
  const list = pickable(models.list, needsVision(chat.chat, images.length));
  if (!list.length) {
    select.append(el("option", "", say("panel.noModelReadsImages")));
    select.disabled = true;
    return;
  }
  select.disabled = false;
  for (const m of list) {
    const o = el("option", "", modelLabel(m));
    o.value = m.id;
    select.append(o);
  }
  if (isMissing(models.list, chat.chat.model)) {
    const o = el("option", "", missingLabel(chat.chat.model));
    o.value = chat.chat.model;
    select.append(o);
  }
  select.value = chat.chat.model;
}

function renderGate() {
  const gate = $("gate");
  gate.replaceChildren();
  const show = account.status !== "ready";
  gate.hidden = !show;
  if (!show) return;
  const mark = el("span", "mark big");
  setIcon(mark, "logo");
  gate.append(mark);
  if (account.status === "loading") {
    gate.append(el("p", "muted", say("panel.connecting")));
    return;
  }
  const where = host(account.server);
  const button = (label: string, cls: string, onClick: () => void) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.disabled = account.status === "signing-in";
    b.addEventListener("click", onClick);
    return b;
  };
  const otherAddress = button(say("panel.useAnotherAddress"), "link", openServerDialog);

  if (account.status === "unreachable") {
    gate.append(el("h2", "", say("panel.canTReach", { where })), el("p", "muted", found.length ? say("panel.isNeuralgtrRunningThereOr") : say("panel.isNeuralgtrRunningThereStart")));
    if (found.length) gate.append(foundList());
    if (gateError) gate.append(el("p", "error", gateError));
    gate.append(button(say("panel.tryAgain"), found.length ? "wide" : "primary wide", () => void loadAccountState()), otherAddress);
    return;
  }
  if ((account.status === "signed-out" && !account.access) || (account.status === "signing-in" && connecting)) {
    // Not connected yet. NeuralGTR open in a tab is the likeliest one the person uses: offered first, one click each.
    gate.append(el("h2", "", say("panel.connectToNeuralgtr")), el("p", "muted", found.length ? say("panel.chatWithNeuralgtrBesideAny2") : say("panel.chatWithNeuralgtrBesideAny", { where })));
    if (found.length) gate.append(foundList());
    if (gateError) gate.append(el("p", "error", gateError));
    gate.append(found.length ? button(say("panel.use", { where }), "link", () => void startSignIn()) : button(account.status === "signing-in" ? say("panel.connecting") : say("panel.connectTo", { where }), "primary wide", () => void startSignIn()), otherAddress);
    return;
  }
  gate.append(el("h2", "", say("panel.signInToNeuralgtr")), el("p", "muted", say("panel.neuralgtrAtNeedsAnAccount", { where })));
  if (account.status === "signed-out" && account.error) gate.append(el("p", "error", account.error));
  if (gateError) gate.append(el("p", "error", gateError));
  gate.append(button(account.status === "signing-in" ? say("panel.signingIn") : say("panel.signIn"), "primary wide", () => void startSignIn()), otherAddress);
}

/** Shown on the connect screen when something goes wrong while switching to a found server. */
let gateError: string | null = null;

function foundList(): HTMLElement {
  const box = el("div", "found");
  for (const origin of found) {
    const icon = el("span", "fav");
    setIcon(icon, "logo");
    const use = el("button", "primary", say("panel.useThis"));
    use.type = "button";
    use.addEventListener("click", () => void useServer(origin));
    box.append(el("div", "found-row", icon, el("span", "found-host", host(origin)), use));
  }
  return box;
}

/**
 * Switches to a NeuralGTR found in an open tab: Chrome's question first (inside the click), then a check that the
 * address answers as NeuralGTR before anything is saved, so a page that only calls itself NeuralGTR isn't used.
 */
async function useServer(origin: string) {
  gateError = null;
  if (!(await askServerAccess(origin))) {
    gateError = say("panel.chromeDidnTLetThe", { value: host(origin) });
    return render();
  }
  if (!(await answersAsNeuralgtr(origin))) {
    gateError = say("panel.didnTAnswerAsNeuralgtr", { value: host(origin) });
    return render();
  }
  if (busy(chat)) stop();
  await setServer(origin);
  models = { status: "loading" };
  await loadAccountState();
  // Where accounts are on, the sign-in window follows straight away (the click is still fresh enough for it).
  if (account.status === "signed-out" && account.access) void startSignIn();
}

function renderWorking() {
  const info = modelInfo();
  const label = workingLabel(chat, Date.now(), { provider: info?.provider?.label, warm: !info?.provider && modelWarm() });
  $("working").hidden = !label || showHistory || !canChat(account);
  $("working-text").textContent = label?.title ?? "";
  $("working-detail").textContent = label?.detail ?? "";
  $("working-detail").hidden = !label?.detail;
}

function render() {
  renderGate();
  const ready = canChat(account);
  const empty = ready && !showHistory && !chat.chat.items.length;
  $("empty").hidden = !empty;
  $("history").hidden = !(ready && showHistory);
  $("log").hidden = !ready || showHistory;
  document.querySelector<HTMLElement>(".dock")!.hidden = !ready;
  for (const id of ["history-btn", "new-btn"]) ($(id) as HTMLButtonElement).disabled = !ready;
  renderLog();
  renderModels();
  renderWorking();
  renderImages();
  const err = chat.status === "idle" ? (chat.error ?? accountNote) : models.status === "failed" ? models.error : visionProblem();
  $("error").hidden = !err;
  $("error").textContent = err ?? "";
  const send = $<HTMLButtonElement>("send");
  const replying = busy(chat);
  setIcon(send, replying ? "stop" : "up");
  send.title = replying ? say("panel.stop") : say("panel.send");
  send.setAttribute("aria-label", send.title);
  send.classList.toggle("stopping", replying);
  send.disabled = !replying && (!canSend(chat, $<HTMLTextAreaElement>("input").value, chat.chat.model, images.length) || !!visionProblem());
  renderAccountMenu();
  renderStatus();
  stickToBottom();
}

let pinned = true;
$("scroll").addEventListener("scroll", () => {
  const s = $("scroll");
  pinned = s.scrollHeight - s.scrollTop - s.clientHeight < 40;
});
function stickToBottom() {
  if (pinned) $("scroll").scrollTop = $("scroll").scrollHeight;
}

async function renderHistory() {
  const ul = $("history-list");
  const chats = await savedChats();
  ul.replaceChildren(
    ...(chats.length
      ? chats.map((c) => {
          const open = el("button", "hist-open", el("span", "hist-title", c.title), el("span", "muted small", formatter().dateTime(c.updated, { dateStyle: "medium", timeStyle: "short" })));
          open.type = "button";
          open.addEventListener("click", () => {
            if (busy(chat)) return;
            showHistory = false;
            dispatch({ type: "open", chat: { ...c, model: models.status === "ready" && models.list.some((m) => m.id === c.model) ? c.model : chat.chat.model } });
          });
          const del = el("button", "icon small", "");
          setIcon(del, "cross");
          del.type = "button";
          del.title = say("panel.deleteThisChat");
          del.setAttribute("aria-label", say("panel.deleteThisChat"));
          del.addEventListener("click", () => void deleteChat(c.id));
          return el("li", "hist", open, del);
        })
      : [el("li", "muted", say("panel.noEarlierChatsYetThey"))]),
  );
}

function renderAccountMenu() {
  const head = $("menu-account");
  head.replaceChildren();
  const guestLabel = account.status === "ready" && account.mode === "off" ? say("panel.noAccountNeeded") : say("panel.guest");
  if (account.status === "ready") head.append(el("strong", "", account.user?.email ?? guestLabel), el("span", "muted small", host(account.server)));
  else head.append(el("span", "muted", say("panel.notConnected")));
  $("signout-btn").hidden = !(account.status === "ready" && account.user);
  $("signin-btn").hidden = !(account.status === "ready" && !account.user && account.mode === "optional");
  $("handoff-btn").hidden = !canHandoff();
}

/** The header's pill: the server and one dot, green when NeuralGTR can work, amber when something needs you. */
let paused = false;
function renderStatus() {
  const btn = $("status-btn");
  btn.hidden = !account.server;
  $("status-host").textContent = host(account.server);
  const state = account.status === "loading" || account.status === "signing-in" ? "wait" : account.status === "ready" && !paused ? "ok" : "fix";
  $("status-dot").className = `dot ${state === "ok" ? "" : state}`;
  btn.title = state === "ok" ? say("panel.connectedToCheckTheConnection", { value: host(account.server) }) : paused ? say("panel.neuralgtrIsPausedCheckThe") : say("panel.checkTheConnection");
}

// ---------- the server dialog ----------

function openServerDialog() {
  closeMenu();
  const d = $<HTMLDialogElement>("server-dialog");
  $<HTMLInputElement>("server-input").value = account.server;
  $("server-error").hidden = true;
  d.showModal();
}

$("server-cancel").addEventListener("click", () => $<HTMLDialogElement>("server-dialog").close());
$("server-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const server = cleanServer($<HTMLInputElement>("server-input").value);
  if (!server) {
    $("server-error").textContent = say("panel.thatIsnTAWeb");
    $("server-error").hidden = false;
    return;
  }
  // Asked in the click, before anything else is awaited.
  await askServerAccess(server);
  $<HTMLDialogElement>("server-dialog").close();
  if (busy(chat)) stop();
  await setServer(server);
  models = { status: "loading" };
  await loadAccountState();
});

// ---------- the menu ----------

function closeMenu() {
  $("menu").hidden = true;
  $("menu-btn").setAttribute("aria-expanded", "false");
}
$("menu-btn").addEventListener("click", async (e) => {
  e.stopPropagation();
  const menu = $("menu");
  if (!menu.hidden) return closeMenu();
  const s = await ask<{ askEvery: boolean; paused: boolean }>({ type: "status" });
  $<HTMLInputElement>("ask-every").checked = !!s?.askEvery;
  $("pause-btn").textContent = s?.paused ? say("panel.resumeNeuralgtr") : say("panel.pauseNeuralgtr");
  menu.hidden = false;
  $("menu-btn").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", (e) => {
  if (!$("menu").hidden && !$("menu").contains(e.target as Node)) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeMenu();
});
$("ask-every").addEventListener("change", (e) => void ask({ type: "ask-every", on: (e.target as HTMLInputElement).checked }));
$("settings-btn").addEventListener("click", () => {
  closeMenu();
  void chrome.tabs.create({ url: chrome.runtime.getURL("settings.html") });
});
$("pause-btn").addEventListener("click", async () => {
  closeMenu();
  const s = await ask<{ paused: boolean }>({ type: "status" });
  await ask({ type: "pause", paused: !s.paused });
});

// ---------- checking the connection (connection.ts) ----------

type Status = { paused: boolean; callers: { client: string; from: string }[]; links: { id: string; name: string; connected: boolean }[] };

async function openCheck() {
  closeMenu();
  const d = $<HTMLDialogElement>("check-dialog");
  if (!d.open) d.showModal();
  const list = $("check-list");
  if (!list.children.length) list.replaceChildren(el("li", "loading", say("panel.checking")));
  const a = await loadAccount();
  const [st, access] = await Promise.all([ask<Status>({ type: "status" }), hasServerAccess(a.server)]);
  let reachable: boolean | null = null;
  let session: Awaited<ReturnType<typeof serverSession>> | null = null;
  if (access) {
    try {
      session = await serverSession(a, AbortSignal.timeout(6000));
      reachable = true;
    } catch {
      reachable = false;
    }
  }
  const info = modelInfo();
  const origin = new URL(a.server).origin;
  const rows = connectionChecks({
    host: host(a.server),
    paused: st.paused,
    access,
    reachable,
    account: session ? { mode: session.mode, email: session.user?.email ?? null } : null,
    model: info ? { name: modelTitle(info), tools: info.tools !== false } : null,
    pages: st.callers.filter((c) => c.from === origin).length,
    desktop: { linked: st.links.length > 0, connected: st.links.some((l) => l.connected) },
  });
  paused = st.paused;
  renderStatus();
  list.replaceChildren(
    ...rows.map((r) => {
      const icon = el("span", "check-icon");
      setIcon(icon, r.state === "ok" ? "check" : r.state === "fix" ? "alert" : "info");
      const text = el("span", "check-text", el("span", "", r.title), r.detail ? el("span", "muted", r.detail) : null);
      const li = el("li", `check ${r.state}`, icon, text);
      if (r.action) {
        const b = el("button", r.state === "fix" ? "primary" : "", r.action.label);
        b.type = "button";
        const id = r.action.id;
        b.addEventListener("click", () => void checkAction(id));
        li.append(b);
      }
      return li;
    }),
  );
  if (overall(rows) === "ok" && account.status !== "ready") void loadAccountState();
}

async function checkAction(id: CheckAction) {
  const server = account.server;
  switch (id) {
    case "allow":
      // Asked first, inside the click.
      if (await askServerAccess(server)) await loadAccountState();
      break;
    case "retry":
      await loadAccountState();
      break;
    case "change-server":
      $<HTMLDialogElement>("check-dialog").close();
      return openServerDialog();
    case "sign-in":
      $<HTMLDialogElement>("check-dialog").close();
      return void startSignIn();
    case "resume":
      await ask({ type: "pause", paused: false });
      break;
    case "open-server":
      await chrome.tabs.create({ url: `${server}/app` });
      break;
    case "pair":
      $<HTMLDialogElement>("check-dialog").close();
      return void chrome.tabs.create({ url: chrome.runtime.getURL("settings.html") });
  }
  await openCheck();
}

// ---------- Continue in Code (docs/product/browser-extension.md#continue-in-code) ----------
// The web app's hand-off (lib/agent/terminal-handoff-machine.ts): the chat goes to the account under a short code and
// the person runs `ngtr --from-chat <code>` in their project's folder. Signed in only: the code is the account's.

let handoff: TerminalHandoffState = { status: "idle" };
let handoffAttempt = 0;
const HANDOFF_TIMEOUT_MS = 30_000;

const canHandoff = () => account.status === "ready" && !!account.user && !busy(chat) && chat.chat.items.some((it) => it.kind === "user");

function dispatchHandoff(ev: TerminalHandoffEvent) {
  const before = handoff;
  handoff = handoffTransition(handoff, ev);
  if (handoff === before) return;
  if (handoff.status === "making" && before.status !== "making") void makeHandoff(handoff);
  renderHandoff();
}

async function makeHandoff(s: Extract<TerminalHandoffState, { status: "making" }>) {
  const a = await loadAccount();
  const ctl = AbortSignal.timeout(HANDOFF_TIMEOUT_MS);
  try {
    const res = await fetch(`${a.server}/api/handoffs`, { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders(a) }, credentials: "omit", body: JSON.stringify(payloadOf(s)), signal: ctl });
    const data = (await res.json().catch(() => ({}))) as { code?: string; expiresAt?: number; error?: string };
    if (!res.ok || !data.code || !data.expiresAt) throw new Error(data.error || say("account.theServerAnswered", { status: res.status }));
    dispatchHandoff({ type: "made", attempt: s.attempt, code: data.code, expiresAt: data.expiresAt });
  } catch (e) {
    dispatchHandoff({ type: "failed", attempt: s.attempt, error: ctl.aborted ? "timeout" : e instanceof Error ? e.message : String(e) });
  }
}

function renderHandoff() {
  const d = $<HTMLDialogElement>("handoff-dialog");
  if (handoff.status === "idle") {
    if (d.open) d.close();
    return;
  }
  const ready = handoff.status === "ready";
  $("handoff-edit").hidden = ready;
  $("handoff-ready").hidden = !ready;
  const cancel = $<HTMLButtonElement>("handoff-cancel");
  const make = $<HTMLButtonElement>("handoff-make");
  cancel.hidden = ready;
  cancel.textContent = say("panel.cancel");
  if (handoff.status === "ready") {
    $("handoff-command").textContent = handoff.command;
    $("handoff-once").textContent = say("panel.handoffOnce", { time: formatter().dateTime(handoff.expiresAt, { hour: "numeric", minute: "2-digit" }) });
    make.textContent = say("panel.handoffDone");
    make.disabled = false;
    $("handoff-error").hidden = true;
    return;
  }
  const goal = $<HTMLTextAreaElement>("handoff-goal");
  if (goal.value !== handoff.goal) goal.value = handoff.goal;
  goal.disabled = handoff.status === "making";
  const include = $<HTMLInputElement>("handoff-include");
  include.checked = handoff.include;
  include.disabled = handoff.status === "making";
  $("handoff-include-text").textContent = say("panel.handoffInclude", { count: contextMessages(handoff.req.chat).kept.length });
  make.textContent = handoff.status === "making" ? say("panel.handoffMaking") : say("panel.handoffMake");
  make.disabled = !canMake(handoff);
  const error = handoff.status === "open" ? handoff.error : null;
  $("handoff-error").hidden = !error;
  $("handoff-error").textContent = error === "timeout" ? say("panel.handoffTimeout") : error ? say("panel.handoffFailed", { error }) : "";
}

$("handoff-btn").addEventListener("click", () => {
  closeMenu();
  if (!canHandoff()) return;
  setIcon($("handoff-copy"), "copy");
  dispatchHandoff({ type: "open", req: { id: uid(), goal: "", via: "menu", chat: { title: chat.chat.title, messages: chatMessages(chat.chat) } } });
  $<HTMLDialogElement>("handoff-dialog").showModal();
});
$("handoff-goal").addEventListener("input", (e) => dispatchHandoff({ type: "edit", goal: (e.target as HTMLTextAreaElement).value }));
$("handoff-include").addEventListener("change", (e) => dispatchHandoff({ type: "include", on: (e.target as HTMLInputElement).checked }));
$("handoff-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (handoff.status === "ready") dispatchHandoff({ type: "close" });
  else dispatchHandoff({ type: "make", attempt: ++handoffAttempt });
});
$("handoff-cancel").addEventListener("click", () => dispatchHandoff({ type: "close" }));
// Esc closes the dialog: the hand-off ends with it (one already left in the account just expires).
$("handoff-dialog").addEventListener("close", () => dispatchHandoff({ type: "close" }));
$("handoff-copy").addEventListener("click", () => {
  if (handoff.status !== "ready") return;
  void navigator.clipboard.writeText(handoff.command).then(() => setIcon($("handoff-copy"), "check"));
});

$("status-btn").addEventListener("click", () => void openCheck());
$("check-btn").addEventListener("click", () => void openCheck());
$("check-close").addEventListener("click", () => $<HTMLDialogElement>("check-dialog").close());
$("server-btn").addEventListener("click", openServerDialog);
$("signin-btn").addEventListener("click", () => {
  closeMenu();
  void startSignIn();
});

// ---------- the composer ----------

const input = $<HTMLTextAreaElement>("input");
function grow() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 200)}px`;
}
input.addEventListener("input", () => {
  grow();
  render();
});
input.addEventListener("keydown", (e) => {
  if (sendsMessage(e, prefs.sendKey)) {
    e.preventDefault();
    $<HTMLFormElement>("composer").requestSubmit();
  }
});

$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy(chat)) return stop();
  const text = input.value;
  if (!canSend(chat, text, chat.chat.model, images.length) || visionProblem()) return;
  const at = ++attempt;
  const sent = images;
  images = [];
  input.value = "";
  accountNote = null;
  grow();
  showHistory = false;
  const shared = await shareCurrentTab();
  const wire = text.trim() + (shared?.note ?? "");
  const tab = shared?.tab;
  dispatch({ type: "send", attempt: at, text: text.trim(), wire, images: sent, tab, now: Date.now() });
});

$("tab-chip").addEventListener("click", () => {
  if (tabRefused) return;
  useTab = !useTab;
  renderTab();
});

$<HTMLSelectElement>("model").addEventListener("change", (e) => {
  const model = (e.target as HTMLSelectElement).value;
  defaultModel = model;
  void chrome.storage.local.set({ [MODEL_KEY]: model });
  dispatch({ type: "model", model });
});

$("new-btn").addEventListener("click", () => {
  if (busy(chat)) stop();
  showHistory = false;
  images = [];
  dispatch({ type: "open", chat: blankChat() });
  input.focus();
});

$("history-btn").addEventListener("click", () => {
  showHistory = !showHistory;
  if (showHistory) void renderHistory();
  render();
});

// Signing in or out in another panel (another window) shows here too.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.server || changes.token) void loadAccountState();
  else if (changes[COMPUTERS_CHANGED] && models.status !== "loading") void loadModels();
  if (changes.paused) {
    paused = !!changes.paused.newValue;
    renderStatus();
  }
  if (changes[MODEL_KEY]) {
    defaultModel = typeof changes[MODEL_KEY].newValue === "string" ? changes[MODEL_KEY].newValue : "";
    // A chat that hasn't started takes the new default; one under way keeps its model.
    if (!chat.chat.items.length && !images.length && models.status === "ready" && models.list.some((m) => m.id === defaultModel)) dispatch({ type: "model", model: defaultModel });
  }
  if (changes[CHATS_KEY]) {
    // Deleted on the settings page: the open chat goes too, unless it is being answered (it is saved again then).
    const left = (changes[CHATS_KEY].newValue as Chat[] | undefined) ?? [];
    if (!left.length && chat.chat.items.length && !busy(chat)) dispatch({ type: "open", chat: blankChat() });
    if (showHistory) void renderHistory();
  }
});

// Settings changed: the chat goes on, in the new language and with the new choices from the next message.
onPreferences((now, before) => {
  prefs = now;
  if (now.useTab !== before.useTab) {
    useTab = now.useTab;
    renderTab();
  }
  if (now.language !== before.language) void useLanguage(now.language).then(renderWords);
});

/** Every word on the page again, after the language changed. */
function renderWords() {
  fillText();
  lastItems = [];
  shownImages = null;
  renderTab();
  if (showHistory) void renderHistory();
  renderHandoff();
  render();
}

fillText();
fillIcons();
void ask<{ paused: boolean }>({ type: "status" }).then((st) => {
  paused = !!st?.paused;
  renderStatus();
});
void refreshTab();
void loadAccountState();
render();
input.focus();
