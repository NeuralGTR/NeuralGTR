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
import { markModelActive, modelWarm } from "@/lib/chat/wait-status";
import { BROWSER_PROTOCOL, BROWSER_PROMPT, describeBrowserCall, type FromExtension, type ToExtension, USER_BROWSER_TOOLS } from "@/lib/browser/tools";
import { identityBlock } from "@/lib/models/identity";
import { chooseModel, offeredModels } from "@/lib/models/model-choice";
import { modelCard } from "@/lib/models/model-strengths";
import { modelName } from "@/lib/models/providers";
import { repairToolCall } from "@/lib/tools/repair";

import { askServerAccess, authHeaders, cleanServer, hasServerAccess, loadAccount, serverSession, setServer, signIn, signOut } from "../account";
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
  slimChat,
  startAccount,
  startPanel,
  transition,
  workingLabel,
} from "../panel-machine";
import type { PageRequest } from "../background";
import { fillIcons, setIcon } from "./icons";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ask = <T>(m: PageRequest) => chrome.runtime.sendMessage(m) as Promise<T>;
const uid = () => crypto.randomUUID();
const MAX_CHATS = 30;
const REPLY_TOKENS = 4096;

// ---------- state ----------

let account: AccountState = startAccount("");
let chat: ChatState = startPanel(newChat(uid(), "", Date.now()));
let models: { status: "loading" } | { status: "ready"; list: ModelInfo[] } | { status: "failed"; error: string } = { status: "loading" };
let attempt = 0;
let accountAttempt = 1;
let replyAbort: AbortController | null = null;
let showHistory = false;
let useTab = true;
/** Images attached to the message being written (data URLs, scaled down). */
let images: string[] = [];

function dispatchAccount(ev: AccountEvent) {
  const before = account;
  account = accountTransition(account, ev);
  if (account === before) return;
  if (account.status === "ready" && before.status !== "ready") void loadModels();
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

function systemPrompt(model: ModelInfo | string): string {
  const now = new Date();
  return [
    identityBlock(model, "chat", { extension: true }),
    `Today is ${now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}, ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} where the user is.`,
    BROWSER_PROMPT,
    "You run in a side panel next to the user's browser tab. When they let you use the tab they're looking at, their message ends with its tab id, title and address: act on that tab unless they ask for another. Keep replies short; the panel is narrow.",
  ].join("\n\n");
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
    const res = await fetch(`${a.server}/api/chat`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", ...authHeaders(a) },
      signal: ac.signal,
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: systemPrompt(info ?? model) }, ...chat.chat.messages],
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: REPLY_TOKENS,
        web_search: false,
        read_links: false,
        ...(tools.length ? { tools } : {}),
      }),
    });
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as { error?: unknown; signIn?: boolean };
      if (res.status === 401 && err.signIn) {
        await signOut();
        dispatchAccount({ type: "signed-out", error: errorText(err.error, "Sign in again.") });
      }
      return dispatch({ type: "failed", attempt: at, error: errorText(err.error, `The server answered ${res.status}.`), now: Date.now() });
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
    const msg = e instanceof TypeError ? `Couldn't reach ${a.server}. Is the server running, and is the address right (More → Server)?` : e instanceof Error ? e.message : String(e);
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

async function refreshTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  current = tab ?? null;
  renderTab();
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

/** Puts the tab in the NeuralGTR group, so NeuralGTR can use it; the note for the model. */
async function shareCurrentTab(): Promise<{ note: string; tab: { title: string; url: string } } | { error: string } | null> {
  if (!useTab || !current?.id || !isWeb(current.url)) return null;
  const r = await ask<{ ok?: boolean; error?: string }>({ type: "share-tab", tabId: current.id });
  if (r?.error) return { error: r.error };
  const title = current.title || host(current.url!);
  return { note: `\n\n(I'm looking at tab ${current.id}: “${title}” — ${current.url})`, tab: { title, url: current.url! } };
}

// ---------- images attached to the next message ----------

/** Longest side of an image sent to the model, as in the main app (MAX_IMAGE_SIDE in lib/chat/attachments.ts). */
const MAX_IMAGE_SIDE = 1024;

async function imageDataUrl(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't read the image.");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background in JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Couldn't read the image."));
    r.readAsDataURL(blob);
  });
}

let imageNote: string | null = null;

/** Adds pasted, dropped or picked files: images only, up to MAX_IMAGES; anything else is said, not dropped silently. */
async function addImages(files: Iterable<File>) {
  imageNote = null;
  for (const f of files) {
    if (!f.type.startsWith("image/")) {
      imageNote = `${f.name || "That file"} isn't an image. The side panel takes images; for other files use NeuralGTR itself.`;
      continue;
    }
    if (images.length >= MAX_IMAGES) {
      imageNote = `Up to ${MAX_IMAGES} images a message.`;
      break;
    }
    try {
      images = [...images, await imageDataUrl(f)];
    } catch {
      imageNote = `Couldn't read ${f.name || "the image"}.`;
    }
  }
  // With images, only models that read them are offered: switch if this one doesn't.
  pickVisionModel();
  render();
}

function pickVisionModel() {
  if (models.status !== "ready" || !needsVision(chat.chat, images.length)) return;
  const list = pickable(models.list, true);
  if (!list.length || list.some((m) => m.id === chat.chat.model)) return;
  dispatch({ type: "model", model: chooseModel(list, "", false) || list[0].id });
}

/** Why it can't send with images now, if it can't: no served model reads them. */
function visionProblem(): string | null {
  if (imageNote) return imageNote;
  if (models.status !== "ready" || !needsVision(chat.chat, images.length) || pickable(models.list, true).length) return null;
  return "None of your models can read images. Remove the image, or connect a model that sees images in NeuralGTR (Settings → Models).";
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
      img.alt = `Image ${i + 1}`;
      const del = el("button", "thumb-del", "");
      setIcon(del, "cross");
      del.type = "button";
      del.title = "Remove this image";
      del.setAttribute("aria-label", "Remove this image");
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
    dispatchAccount({ type: "load-failed", attempt: at, error: e instanceof Error && e.name !== "TimeoutError" && !(e instanceof TypeError) ? e.message : `Couldn't reach ${a.server}.` });
  }
}

/** The Sign in button: access to the server first (inside the click), then the sign-in window if the server has accounts. */
async function startSignIn() {
  if (account.status !== "signed-out" && account.status !== "unreachable") return;
  const server = account.server;
  const at = account.attempt;
  const granted = await askServerAccess(server);
  dispatchAccount({ type: "sign-in", attempt: at });
  if (!granted) return dispatchAccount({ type: "sign-in-failed", attempt: at, error: "Chrome didn't give the extension access to the server, so it can't sign in." });
  try {
    const s = await serverSession(await loadAccount(), AbortSignal.timeout(10_000));
    if (s.mode === "off") return dispatchAccount({ type: "signed-in", attempt: at, mode: "off", user: null });
    const user = await signIn(server);
    dispatchAccount({ type: "signed-in", attempt: at, mode: s.mode, user });
  } catch (e) {
    dispatchAccount({ type: "sign-in-failed", attempt: at, error: e instanceof TypeError ? `Couldn't reach ${server}.` : e instanceof Error ? e.message : String(e) });
  }
}

async function loadModels() {
  models = { status: "loading" };
  render();
  const a = await loadAccount();
  try {
    const res = await fetch(`${a.server}/api/models`, { headers: authHeaders(a), credentials: "omit", signal: AbortSignal.timeout(20_000) });
    const body = (await res.json().catch(() => ({}))) as { data?: ModelInfo[]; error?: unknown };
    const list = offeredModels(body.data ?? []);
    if (!list.length) throw new Error(errorText(body.error, "The server has no models to chat with right now."));
    models = { status: "ready", list };
    const saved = ((await chrome.storage.local.get("model")).model as string) ?? "";
    const pick = chooseModel(list, chat.chat.model || saved, !chat.chat.model);
    dispatch({ type: "model", model: pick });
    pickVisionModel();
  } catch (e) {
    models = { status: "failed", error: e instanceof Error && e.name !== "TimeoutError" ? e.message : "The models didn't load. Try again in a moment." };
    render();
  }
}

// ---------- chats kept in this browser ----------

async function savedChats(): Promise<Chat[]> {
  return (((await chrome.storage.local.get("chats")).chats as Chat[]) ?? []).sort((a, b) => b.updated - a.updated);
}

async function saveChat(c: Chat) {
  if (!c.messages.length) return;
  // Images and screenshots stay out of storage (they're big); steps keep their text.
  const slim = slimChat(c);
  const rest = (await savedChats()).filter((x) => x.id !== c.id);
  await chrome.storage.local.set({ chats: [slim, ...rest].slice(0, MAX_CHATS) });
}

async function deleteChat(id: string) {
  await chrome.storage.local.set({ chats: (await savedChats()).filter((x) => x.id !== id) });
  if (chat.chat.id === id && !busy(chat)) dispatch({ type: "open", chat: newChat(uid(), chat.chat.model, Date.now()) });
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
          img.alt = "Attached image";
          row.append(img);
        }
        li.append(row);
      }
      if (it.text) li.append(el("div", "bubble", it.text));
      if (it.tab) {
        const chip = el("span", "on-tab", el("span", "", ""), it.tab.title);
        setIcon(chip.firstChild as HTMLElement, "tab");
        chip.title = it.tab.url;
        li.prepend(chip);
      }
      return li;
    }
    case "reply": {
      const li = el("li", "msg reply");
      if (it.reasoning.trim()) {
        const d = el("details", "thinking", el("summary", "", "Thought"), el("p", "", it.reasoning.trim()));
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
        img.alt = "Screenshot";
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
  if (!web || !current) return;
  const icon = el("span", "fav");
  if (current.favIconUrl && /^https?:|^data:image\//.test(current.favIconUrl)) {
    const img = el("img");
    img.src = current.favIconUrl;
    img.alt = "";
    icon.append(img);
  } else setIcon(icon, "tab");
  chip.append(icon, el("span", "chip-label", current.title || host(current.url!)));
  chip.setAttribute("aria-pressed", String(useTab));
  chip.title = useTab ? `NeuralGTR may use this tab (${host(current.url!)}). Click to leave it out.` : "Click to let NeuralGTR use this tab";
}

function renderModels() {
  const select = $<HTMLSelectElement>("model");
  select.replaceChildren();
  if (models.status !== "ready") {
    select.append(el("option", "", models.status === "loading" ? "Loading…" : "No models"));
    select.disabled = true;
    return;
  }
  const list = pickable(models.list, needsVision(chat.chat, images.length));
  if (!list.length) {
    select.append(el("option", "", "No model reads images"));
    select.disabled = true;
    return;
  }
  select.disabled = false;
  for (const m of list) {
    const o = el("option", "", modelCard(m)?.title ?? modelName(m.id));
    o.value = m.id;
    if (m.provider) o.textContent += ` · ${m.provider.label}`;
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
  const host_ = account.server ? host(account.server) : "";
  if (account.status === "loading") {
    gate.append(el("p", "muted", "Connecting…"));
    return;
  }
  const btn = el("button", "primary wide", account.status === "signing-in" ? "Signing in…" : account.status === "signed-out" && !account.access ? "Connect" : "Sign in");
  btn.type = "button";
  btn.disabled = account.status === "signing-in";
  btn.addEventListener("click", () => void startSignIn());
  const title = el("h2", "", account.status === "unreachable" ? "Can't reach NeuralGTR" : "Sign in to NeuralGTR");
  const text =
    account.status === "unreachable"
      ? account.error
      : account.status === "signed-out" && !account.access
        ? `Connect to your NeuralGTR at ${host_} to chat here. Chrome asks once for access to that address.`
        : `Chat with NeuralGTR beside any page, with your models and usage at ${host_}. It works in the tab you're on, and Pause stops it at once.`;
  gate.append(title, el("p", "muted", text));
  if (account.status === "signed-out" && account.error) gate.append(el("p", "error", account.error));
  gate.append(btn);
  const change = el("button", "link", "Use another server");
  change.type = "button";
  change.addEventListener("click", openServerDialog);
  gate.append(change);
  if (account.status === "unreachable") {
    const retry = el("button", "", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => void loadAccountState());
    gate.insertBefore(retry, change);
  }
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
  const err = chat.status === "idle" ? chat.error : models.status === "failed" ? models.error : visionProblem();
  $("error").hidden = !err;
  $("error").textContent = err ?? "";
  const send = $<HTMLButtonElement>("send");
  const replying = busy(chat);
  setIcon(send, replying ? "stop" : "up");
  send.title = replying ? "Stop" : "Send";
  send.setAttribute("aria-label", send.title);
  send.classList.toggle("stopping", replying);
  send.disabled = !replying && (!canSend(chat, $<HTMLTextAreaElement>("input").value, chat.chat.model, images.length) || !!visionProblem());
  renderAccountMenu();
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
          const open = el("button", "hist-open", el("span", "hist-title", c.title), el("span", "muted small", new Date(c.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })));
          open.type = "button";
          open.addEventListener("click", () => {
            if (busy(chat)) return;
            showHistory = false;
            dispatch({ type: "open", chat: { ...c, model: models.status === "ready" && models.list.some((m) => m.id === c.model) ? c.model : chat.chat.model } });
          });
          const del = el("button", "icon small", "");
          setIcon(del, "cross");
          del.type = "button";
          del.title = "Delete this chat";
          del.setAttribute("aria-label", "Delete this chat");
          del.addEventListener("click", () => void deleteChat(c.id));
          return el("li", "hist", open, del);
        })
      : [el("li", "muted", "No earlier chats yet. They're kept in this browser only.")]),
  );
}

function renderAccountMenu() {
  const head = $("menu-account");
  head.replaceChildren();
  if (account.status === "ready") head.append(el("strong", "", account.user?.email ?? "Not signed in"), el("span", "muted small", host(account.server)));
  else head.append(el("span", "muted", "Not signed in"));
  $("signout-btn").hidden = !(account.status === "ready" && account.user);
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
    $("server-error").textContent = "That isn't a web address (https://… or http://…).";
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
  $("pause-btn").textContent = s?.paused ? "Resume NeuralGTR" : "Pause NeuralGTR";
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
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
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
  grow();
  showHistory = false;
  const shared = await shareCurrentTab();
  let wire = text.trim();
  let tab: { title: string; url: string } | undefined;
  if (shared && "note" in shared) {
    wire += shared.note;
    tab = shared.tab;
  }
  // A tab NeuralGTR may not use (its own server, a blocked site): sent without it, and the chip says why.
  if (shared && "error" in shared) {
    useTab = false;
    renderTab();
    $("tab-chip").title = shared.error;
  }
  dispatch({ type: "send", attempt: at, text: text.trim(), wire, images: sent, tab, now: Date.now() });
});

$("tab-chip").addEventListener("click", () => {
  useTab = !useTab;
  renderTab();
});

$<HTMLSelectElement>("model").addEventListener("change", (e) => {
  const model = (e.target as HTMLSelectElement).value;
  void chrome.storage.local.set({ model });
  dispatch({ type: "model", model });
});

$("new-btn").addEventListener("click", () => {
  if (busy(chat)) stop();
  showHistory = false;
  images = [];
  dispatch({ type: "open", chat: newChat(uid(), chat.chat.model, Date.now()) });
  input.focus();
});

$("history-btn").addEventListener("click", () => {
  showHistory = !showHistory;
  if (showHistory) void renderHistory();
  render();
});

// Signing in or out in another panel (another window) shows here too.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.server || changes.token)) void loadAccountState();
});

fillIcons();
void refreshTab();
void loadAccountState();
render();
input.focus();
