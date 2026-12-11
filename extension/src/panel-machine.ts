/**
 * The side-panel chat's lifecycle (docs/product/browser-extension.md#the-side-panel-chat), as a state machine in the
 * style of web/AGENTS.md#lifecycles-are-state-machines: one union for the phase, one pure `transition`, selectors for
 * the page. pages/panel.ts is the thin driver: it streams the reply, runs the browser tools through the service
 * worker and dispatches the results back here with the attempt they belong to.
 *
 * A turn is rounds of: the model writes (text and maybe tool calls) → the calls run one after another in the browser
 * → their results go back to the model, until a round has no calls, the step cap is reached, the person stops it or a
 * request fails.
 */

import { describeBrowserCall } from "@/lib/browser/tools";
import type { ContentPart } from "@/lib/chat/attachment-content";
import type { ModelInfo } from "@/lib/chat/api-client";
import { type WaitStage, waitStage } from "@/lib/chat/wait-status";
import { translator } from "@/lib/i18n/core";
import { browserLocale } from "@/lib/i18n/locale";

const say = translator("extension", browserLocale());

/** Browser actions in one turn at most, so a looping model can't go on for ever. */
export const MAX_STEPS = 40;

/** Images one message may carry (pasted, dropped or picked). */
export const MAX_IMAGES = 4;

/** A message as the chat API takes it (OpenAI format): a user message with images has parts. */
export interface WireMessage {
  role: "user" | "assistant" | "tool";
  content: string | ContentPart[];
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export interface Step {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** "Clicked e12", from describeBrowserCall. */
  label: string;
  status: "running" | "done" | "failed" | "stopped";
  output?: string;
  /** A screenshot's data URL, shown as a thumbnail (the model gets the text result). */
  image?: string;
}

export type Item =
  /** `images`: data URLs of what the user attached (not kept when the chat is saved). */
  | { kind: "user"; text: string; tab?: SharedTab; images?: string[] }
  | { kind: "reply"; text: string; reasoning: string }
  | { kind: "step"; step: Step }
  | { kind: "note"; text: string; error?: boolean };

/** The tab the person was looking at when they sent a message; `refused`: why NeuralGTR couldn't use it. */
export interface SharedTab {
  title: string;
  url: string;
  refused?: string;
}

export interface Chat {
  id: string;
  title: string;
  model: string;
  items: Item[];
  messages: WireMessage[];
  updated: number;
}

/** One call of a finished round, already repaired against the tools by the driver (or the reason it can't run). */
export type RoundCall = { id: string; name: string; json: string; label: string } & ({ args: Record<string, unknown> } | { error: string });

export type ChatState =
  | { status: "idle"; chat: Chat; error: string | null }
  | {
      status: "replying";
      chat: Chat;
      attempt: number;
      /** Browser actions so far in this turn. */
      steps: number;
      /** Calls of this round still to finish, in the order they run. */
      waiting: string[];
      /** Why it's waiting to try again (a rate limit, a busy server), from the stream client. */
      note: string | null;
      /** When this round's request went out, for the wait line ("Starting the GPU…", `waitLine`). */
      since: number;
      /** Screenshots from this round's calls, sent to a model that sees images once every call has answered. */
      shots: string[];
    };

export type ChatEvent =
  | { type: "send"; attempt: number; text: string; wire: string; images?: string[]; tab?: SharedTab; now: number }
  | { type: "delta"; attempt: number; text: string }
  | { type: "reasoning"; attempt: number; text: string }
  | { type: "restart"; attempt: number }
  | { type: "retry"; attempt: number; note: string | null }
  | { type: "finished"; attempt: number; calls: RoundCall[]; reason: string | null; now: number }
  /** `see`: the model reads images, so a screenshot goes to it too (as a user message after the round's results). */
  | { type: "tool-done"; attempt: number; id: string; ok: boolean; output: string; image?: string; see?: boolean; now: number }
  | { type: "failed"; attempt: number; error: string; now: number }
  | { type: "stop"; now: number }
  | { type: "open"; chat: Chat }
  | { type: "model"; model: string };

export type Effect = { type: "request"; attempt: number } | { type: "run-tool"; attempt: number; id: string; name: string; args: Record<string, unknown> };

export interface Next {
  state: ChatState;
  effects: Effect[];
}

export const newChat = (id: string, model: string, now: number): Chat => ({ id, title: say("chat.newChat"), model, items: [], messages: [], updated: now });

export const startPanel = (chat: Chat): ChatState => ({ status: "idle", chat, error: null });

const same = (state: ChatState): Next => ({ state, effects: [] });

/** The last item, when it's this round's reply (text streams into it). */
function withReply(items: Item[], f: (r: Extract<Item, { kind: "reply" }>) => Extract<Item, { kind: "reply" }>): Item[] {
  const last = items.at(-1);
  if (last?.kind === "reply") return [...items.slice(0, -1), f(last)];
  return [...items, f({ kind: "reply", text: "", reasoning: "" })];
}

const mapSteps = (items: Item[], f: (s: Step) => Step): Item[] => items.map((it) => (it.kind === "step" ? { ...it, step: f(it.step) } : it));

const titleOf = (text: string) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || say("chat.newChat");
};

/** Tool-call ids the model reuses (call_0 every round) are made unique within the chat, so results land on their own step. */
function uniqueId(id: string, chat: Chat, taken: Set<string>): string {
  const used = (x: string) => taken.has(x) || chat.messages.some((m) => m.tool_call_id === x);
  let out = id || "call";
  for (let n = 2; used(out); n++) out = `${id || "call"}_${n}`;
  taken.add(out);
  return out;
}

export function transition(s: ChatState, ev: ChatEvent): Next {
  switch (ev.type) {
    case "open":
      return s.status === "idle" ? same({ status: "idle", chat: ev.chat, error: null }) : same(s);
    case "model":
      return same({ ...s, chat: { ...s.chat, model: ev.model } });
    case "send": {
      // Claimed here, before any request: a second Enter while replying does nothing.
      const images = (ev.images ?? []).slice(0, MAX_IMAGES);
      if (s.status !== "idle" || (!ev.text.trim() && !images.length)) return same(s);
      const first = !s.chat.messages.length;
      // Images first, then the text, as the main app sends them (lib/chat/attachment-content.ts).
      const content: WireMessage["content"] = images.length
        ? [...images.map((url): ContentPart => ({ type: "image_url", image_url: { url } })), { type: "text", text: ev.wire || "(See the image.)" }]
        : ev.wire;
      const chat: Chat = {
        ...s.chat,
        title: first ? titleOf(ev.text || "Image") : s.chat.title,
        items: [...s.chat.items, { kind: "user", text: ev.text, ...(ev.tab ? { tab: ev.tab } : {}), ...(images.length ? { images } : {}) }],
        messages: [...s.chat.messages, { role: "user", content }],
        updated: ev.now,
      };
      return { state: { status: "replying", chat, attempt: ev.attempt, steps: 0, waiting: [], note: null, since: ev.now, shots: [] }, effects: [{ type: "request", attempt: ev.attempt }] };
    }
    case "stop": {
      if (s.status !== "replying") return same(s);
      // Calls that never got a result still need one, or the next request is malformed (a tool call with no answer).
      const unanswered = s.waiting.map((id): WireMessage => ({ role: "tool", tool_call_id: id, content: "The user stopped this before it ran." }));
      const items = mapSteps(s.chat.items, (st) => (st.status === "running" ? { ...st, status: "stopped" } : st));
      return same({ status: "idle", chat: { ...s.chat, items: [...items, { kind: "note", text: "Stopped." }], messages: [...s.chat.messages, ...unanswered], updated: ev.now }, error: null });
    }
  }

  // Everything below is a result of the current attempt; anything else is stale.
  if (s.status !== "replying" || ev.attempt !== s.attempt) return same(s);
  switch (ev.type) {
    case "delta":
      return same({ ...s, note: null, chat: { ...s.chat, items: withReply(s.chat.items, (r) => ({ ...r, text: r.text + ev.text })) } });
    case "reasoning":
      return same({ ...s, note: null, chat: { ...s.chat, items: withReply(s.chat.items, (r) => ({ ...r, reasoning: r.reasoning + ev.text })) } });
    case "restart": {
      const last = s.chat.items.at(-1);
      return same(last?.kind === "reply" ? { ...s, chat: { ...s.chat, items: s.chat.items.slice(0, -1) } } : s);
    }
    case "retry":
      return same({ ...s, note: ev.note });
    case "failed": {
      const items = mapSteps(s.chat.items, (st) => (st.status === "running" ? { ...st, status: "failed" } : st));
      const unanswered = s.waiting.map((id): WireMessage => ({ role: "tool", tool_call_id: id, content: "This didn't run: the request failed." }));
      return same({ status: "idle", chat: { ...s.chat, items, messages: [...s.chat.messages, ...unanswered], updated: ev.now }, error: ev.error });
    }
    case "finished": {
      if (s.waiting.length) return same(s);
      const last = s.chat.items.at(-1);
      const text = last?.kind === "reply" ? last.text : "";
      if (!ev.calls.length) {
        const items = [...s.chat.items];
        if (!text.trim() && last?.kind !== "reply") items.push({ kind: "note", text: say("chat.theModelSentAnEmpty"), error: true });
        if (ev.reason === "length") items.push({ kind: "note", text: say("chat.theReplyHitTheModel") });
        const messages: WireMessage[] = text ? [...s.chat.messages, { role: "assistant", content: text }] : s.chat.messages;
        return same({ status: "idle", chat: { ...s.chat, items, messages, updated: ev.now }, error: null });
      }
      if (s.steps + ev.calls.length > MAX_STEPS) {
        const items: Item[] = [...s.chat.items, { kind: "note", text: say("chat.stoppedAfterBrowserActionsIn", { steps: s.steps }) }];
        const messages: WireMessage[] = text ? [...s.chat.messages, { role: "assistant", content: text }] : s.chat.messages;
        return same({ status: "idle", chat: { ...s.chat, items, messages, updated: ev.now }, error: null });
      }
      const taken = new Set<string>();
      const calls = ev.calls.map((c) => ({ ...c, id: uniqueId(c.id, s.chat, taken) }));
      const assistant: WireMessage = { role: "assistant", content: text, tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.json } })) };
      const refused = calls.filter((c) => "error" in c);
      const toRun = calls.filter((c): c is Extract<RoundCall, { args: Record<string, unknown> }> => "args" in c);
      const items: Item[] = [
        ...s.chat.items,
        ...calls.map((c): Item => ({ kind: "step", step: "error" in c ? { id: c.id, name: c.name, args: {}, label: c.label, status: "failed", output: c.error } : { id: c.id, name: c.name, args: c.args, label: c.label, status: "running" } })),
      ];
      const messages: WireMessage[] = [...s.chat.messages, assistant, ...refused.map((c): WireMessage => ({ role: "tool", tool_call_id: c.id, content: "error" in c ? c.error : "" }))];
      const next: ChatState = { ...s, steps: s.steps + toRun.length, waiting: toRun.map((c) => c.id), note: null, shots: [], chat: { ...s.chat, items, messages, updated: ev.now } };
      // Every call was refused: the errors go straight back to the model.
      if (!toRun.length) return { state: { ...next, since: ev.now }, effects: [{ type: "request", attempt: s.attempt }] };
      return { state: next, effects: toRun.map((c) => ({ type: "run-tool", attempt: s.attempt, id: c.id, name: c.name, args: c.args })) };
    }
    case "tool-done": {
      if (!s.waiting.includes(ev.id)) return same(s);
      const items = mapSteps(s.chat.items, (st) => (st.id === ev.id ? { ...st, status: ev.ok ? "done" : "failed", output: ev.output, ...(ev.image ? { image: ev.image } : {}) } : st));
      const waiting = s.waiting.filter((x) => x !== ev.id);
      const shots = ev.image && ev.see ? [...s.shots, ev.image] : s.shots;
      const messages: WireMessage[] = [...s.chat.messages, { role: "tool", tool_call_id: ev.id, content: ev.output }];
      if (waiting.length) return same({ ...s, waiting, shots, chat: { ...s.chat, items, messages } });
      // A tool result is text only: the round's screenshots follow as one user message, after every result.
      if (shots.length)
        messages.push({
          role: "user",
          content: [{ type: "text", text: "(Sent by the app, not the user.) The screenshot from user_browser_screenshot:" }, ...shots.map((url): ContentPart => ({ type: "image_url", image_url: { url } }))],
        });
      return { state: { ...s, waiting, shots: [], since: ev.now, chat: { ...s.chat, items, messages } }, effects: [{ type: "request", attempt: s.attempt }] };
    }
  }
}

// ---------- selectors ----------

export const busy = (s: ChatState) => s.status === "replying";

/**
 * What the working line says: the running step, a retry note, nothing once the reply is writing, and while the
 * model hasn't started the same words as the main app (lib/chat/wait-status.ts: "Starting the GPU…", "Waiting for
 * <provider>…"), so a cold start reads as work in progress. `now` comes from the driver's ticker.
 */
export function workingLabel(s: ChatState, now: number, ctx: { provider?: string; warm?: boolean } = {}): WaitStage | null {
  if (s.status !== "replying") return null;
  if (s.note) return { title: s.note };
  // Calls run one after another: the first still waiting is the one running now.
  const running = s.chat.items.find((it) => it.kind === "step" && it.step.id === s.waiting[0]);
  if (running?.kind === "step") return { title: `${describeBrowserCall(running.step.name, running.step.args, true)}…` };
  const last = s.chat.items.at(-1);
  if (last?.kind === "reply" && (last.text || last.reasoning)) return last.text ? null : { title: "Thinking…" };
  const files = s.chat.messages.at(-1)?.role === "user" && Array.isArray(s.chat.messages.at(-1)?.content);
  return waitStage(now - s.since, { ...ctx, files }) ?? { title: "Thinking…" };
}

export const canSend = (s: ChatState, text: string, model: string, images = 0) => s.status === "idle" && (!!text.trim() || images > 0) && !!model;

/** Whether the chat needs a model that reads images: images waiting to be sent, or images already in it. */
export const needsVision = (chat: Chat, pending: number) =>
  pending > 0 || chat.messages.some((m) => m.role === "user" && Array.isArray(m.content) && m.content.some((p) => p.type === "image_url"));

/** The models the picker offers: only ones that read images when the chat has some. */
export const pickable = (list: ModelInfo[], vision: boolean) => (vision ? list.filter((m) => m.vision) : list);

/**
 * A chat as it is kept in this browser: images out (they're big, and chrome.storage.local has a quota). The model is
 * told an image was there, so a reopened chat still makes sense.
 */
export function slimChat(c: Chat): Chat {
  return {
    ...c,
    items: c.items.map((it) => (it.kind === "step" && it.step.image ? { ...it, step: { ...it.step, image: undefined } } : it.kind === "user" && it.images ? { ...it, images: undefined } : it)),
    messages: c.messages.map((m) =>
      Array.isArray(m.content)
        ? {
            ...m,
            content: m.content
              .map((p) => (p.type === "text" ? p.text : "(An image was here; it isn't kept after the chat closes.)"))
              .join("\n"),
          }
        : m,
    ),
  };
}

// ---------- the panel's account: which server, signed in or not ----------

export type ServerMode = "off" | "optional" | "required";

export type AccountState =
  | { status: "loading"; attempt: number; server: string }
  /** Needs the person: access to the server (`access` false), or a sign-in on a server that requires one. */
  | { status: "signed-out"; attempt: number; server: string; access: boolean; error: string | null }
  /** `guest`: a guest signing in from the menu, who goes back to chatting as a guest if it doesn't finish. */
  | { status: "signing-in"; attempt: number; server: string; guest?: ServerMode }
  /** Can chat: signed in, or as a guest on a server where accounts are off or optional (`user` null). */
  | { status: "ready"; attempt: number; server: string; mode: ServerMode; user: { email: string } | null }
  | { status: "unreachable"; attempt: number; server: string; error: string };

export type AccountEvent =
  | { type: "load"; attempt: number; server: string }
  | { type: "loaded"; attempt: number; access: boolean; mode: ServerMode | null; user: { email: string } | null }
  | { type: "load-failed"; attempt: number; error: string }
  | { type: "sign-in"; attempt: number }
  | { type: "signed-in"; attempt: number; mode: ServerMode; user: { email: string } | null }
  | { type: "sign-in-failed"; attempt: number; error: string }
  /** The server said the token ended (401), or the person signed out. */
  | { type: "signed-out"; error: string | null };

export const startAccount = (server: string): AccountState => ({ status: "loading", attempt: 1, server });

export function accountTransition(s: AccountState, ev: AccountEvent): AccountState {
  switch (ev.type) {
    case "load":
      // A new server or a retry: a new attempt, nothing carried over.
      return { status: "loading", attempt: ev.attempt, server: ev.server };
    case "sign-in":
      // From the gate, or a guest signing in from the menu.
      if (s.status === "ready" && !s.user && s.mode === "optional") return { status: "signing-in", attempt: ev.attempt, server: s.server, guest: s.mode };
      if (s.status !== "signed-out" && s.status !== "unreachable") return s;
      return { status: "signing-in", attempt: ev.attempt, server: s.server };
    case "signed-out":
      // Where guests may chat, an ended session just makes them a guest again.
      if (s.status === "ready" && s.mode !== "required") return { ...s, user: null };
      return s.status === "ready" || s.status === "loading" ? { status: "signed-out", attempt: s.attempt, server: s.server, access: true, error: ev.error } : s;
  }
  if (ev.attempt !== s.attempt) return s;
  switch (ev.type) {
    case "loaded":
      if (s.status !== "loading") return s;
      if (!ev.access || !ev.mode) return { status: "signed-out", attempt: s.attempt, server: s.server, access: false, error: null };
      // Guests need no account (docs/product/direction.md): only a server that requires one asks to sign in first.
      if (ev.mode !== "required" || ev.user) return { status: "ready", attempt: s.attempt, server: s.server, mode: ev.mode, user: ev.user };
      return { status: "signed-out", attempt: s.attempt, server: s.server, access: true, error: null };
    case "load-failed":
      return s.status === "loading" ? { status: "unreachable", attempt: s.attempt, server: s.server, error: ev.error } : s;
    case "signed-in":
      return s.status === "signing-in" ? { status: "ready", attempt: s.attempt, server: s.server, mode: ev.mode, user: ev.user } : s;
    case "sign-in-failed":
      if (s.status === "signing-in" && s.guest) return { status: "ready", attempt: s.attempt, server: s.server, mode: s.guest, user: null };
      return s.status === "signing-in" ? { status: "signed-out", attempt: s.attempt, server: s.server, access: true, error: ev.error } : s;
  }
}

export const canChat = (a: AccountState) => a.status === "ready";
