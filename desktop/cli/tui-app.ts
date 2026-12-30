/**
 * `ngtr`'s full-screen interface (docs/product/code.md#the-full-screen-interface), the driver: it reads keys in raw
 * mode, keeps the editor, menu, panel and scroll state, answers approvals and plugin questions, runs slash commands,
 * and draws `frame` (tui.ts) on the terminal's alternate screen whenever something changes. The terminal is put back
 * as it was however ngtr ends.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

import type { BrowserLinkStatus } from "@/lib/browser/link";
import { streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { SIDE_MAX_TOKENS, sideQuestionMessages } from "@/lib/chat/side-question";
import { WARM_MS, waitStage, type WaitStage } from "@/lib/chat/wait-status";
import { builtInSkill, matchCommands, parseCommand, skillMessage, slashCommands, type CustomList, type SlashCommand } from "@/lib/agent/commands";
import type { AgentHost } from "@/lib/agent/host";
import { newId, type AgentItem } from "@/lib/agent/loop";
import { attentionWatcher, worthAnnouncing, type AttentionSettings } from "@/lib/agent/attention";
import { applyEvent, type Approval, type CodeSession, type CommandRun, type HostView, type RunContext } from "@/lib/agent/protocol";
import { questionOf, waitingCall, yesGuard } from "@/lib/agent/question";
import { alwaysKeeps, type Mode } from "@/lib/agent/tools";
import { sessionAsMessages } from "@/lib/agent/transcript";
import { identityBlock } from "@/lib/models/identity";
import { shortTokens } from "@/lib/models/catalog";
import { modelTitle } from "@/lib/models/model-strengths";

import type { Attachment } from "@/types/chat";

import { spawn } from "../src/start.js";
import type { AskPlugin, LocalPlugin } from "../src/code/local-calls.js";

import { insertMentions, pictureName, picturesAfterEdit } from "@/lib/chat/image-mentions";
import { completeMention, matchFiles, mentionAt } from "@/lib/agent/mentions";

import { projectFiles } from "../src/code/project-files.js";
import { git as projectGit } from "../src/code/tools.js";
import { cleanPaste, clipboardImage, fileAttachment, mentionAttachments, pastedImagePath, resolvePath, shellAttachment } from "./attach.js";

import { filterPalette, lastUndoable, sessionChoices } from "./commands.js";
import { parseUnifiedDiff, untrackedFile, type DiffView } from "./diffview.js";
import { actions, bindingFor, keyLabel, languageError, loadPrefs, loadThemes, matches, savePrefs, type Target } from "./prefs.js";
import { whatsNew } from "./whats-new.js";
import { pairedText } from "./phones.js";
import { colorDepth, edit, emptyEditor, frame, helpLines, markdown, modeHelp, modeLabel, paint, readMouse, SCREEN_OFF, SCREEN_ON, themeColors, replyNotStarted, setText, type Colors, type Editor, type Hidden, type Key, type Line, type Menu, type Question, type Screen } from "./tui.js";
import { envLocale, translator } from "../src/i18n.js";
import { currentLanguage, ngtrLocale, parseLanguage, useLanguage, type Language } from "./language.js";
import { LOCALE_NAMES, LOCALES } from "@/messages/locales";

const say = translator("ngtr.app", ngtrLocale);

const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];
type ToolItem = Extract<AgentItem, { kind: "tool" }>;

/** The slash commands only the terminal has, shown in the / menu beside the shared ones (lib/agent/commands.ts). */
const tuiCommands = (): SlashCommand[] => [
  { name: "help", description: say("keysAndCommands"), kind: "app" },
  { name: "model", description: say("pickTheModel"), kind: "app" },
  { name: "mode", description: say("pickThePermissionMode"), kind: "app" },
  { name: "approve", description: say("carryOutThePlanIt"), kind: "app" },
  { name: "undo", description: say("takeBackTheLastMessage"), kind: "app" },
  { name: "redo", description: say("putBackWhatUndoTook"), kind: "app" },
  { name: "sessions", description: say("pickAnotherSessionInThis"), kind: "app" },
  { name: "diff", description: say("theChangesInThisFolder"), kind: "app" },
  { name: "theme", description: say("pickTheColoursSavedIn"), kind: "app" },
  { name: "language", description: say("pickTheLanguageSavedIn"), kind: "app" },
  { name: "keys", description: say("yourKeyBindingsAndThe"), kind: "app" },
  { name: "plugins", description: say("thePluginsAndTheirHooks"), kind: "app" },
  { name: "browser", description: say("connectYourOwnBrowserThe"), kind: "app" },
  { name: "phone", description: say("pairAPhoneOrBrowser"), kind: "app" },
  { name: "share", description: say("shareThisSessionAs"), kind: "app" },
  { name: "clear", description: say("startANewSessionSame"), kind: "app" },
  { name: "exit", description: say("quitTheSessionIsKept"), kind: "app" },
];
/** Shared commands that need the app's windows; left out of the terminal's menu. */
const APP_ONLY = new Set(["skills", "import-skill", "export-skill"]);

export interface TuiOptions {
  host: AgentHost;
  view: HostView;
  session: CodeSession;
  ctx: RunContext;
  project: string;
  mode: Mode;
  /** A first message given on the command line. */
  task: string;
  /** Files given with `--file`, sent with the first message. */
  files: Attachment[];
  models: ModelInfo[];
  version: string;
  /** The desktop calls ngtr answers itself (src/code/local-calls.ts): skills, custom commands, plugins. */
  call: <T>(channel: string, arg?: unknown) => Promise<T>;
  /** Plugins are asked about through this: ngtr points its asker here while the interface runs. */
  setPluginAsker: (ask: AskPlugin | null) => void;
  /** Other yes/no questions (a project's MCP servers) are asked through this while the interface runs. */
  setConfirmAsker: (ask: ((title: string, text: string) => Promise<boolean>) | null) => void;
  /** One of several answers (a browser asking through the account): the index picked, or null for none. */
  setPickAsker: (ask: ((title: string, text: string, choices: string[]) => Promise<number | null>) | null) => void;
  /** Called on `ngtr reload` from another terminal. */
  onReload: (f: () => void) => void;
  /** The bell and the terminal's notification when a session needs you or finishes (docs/product/code.md#attention). */
  attention: AttentionSettings;
  /** `/phone` (cli/phones.ts): what to show for its arguments. */
  phone: (args: string) => Promise<Line[]>;
  /** `/share` (cli/share.ts): the session's link, or what went wrong. */
  share: (sessionId: string, args: string) => Promise<Line[]>;
  /** Hears when a phone or browser pairs, while the interface runs. */
  onPhonePaired: (f: (name: string) => void) => void;
}

export function runTui(o: TuiOptions): Promise<void> {
  const out = process.stdout;
  const input = process.stdin;
  const depth = colorDepth(process.env);
  /** ngtr.json (theme, leader, keys) and the themes, read at start and on reload (cli/prefs.ts). */
  let prefs = loadPrefs();
  let themes = loadThemes();
  /** The terminal's answer about its background, for the `auto` theme. */
  let bgReply: string | null = null;
  let colors: Colors = themeColors(depth, process.env, prefs.theme, themes.themes, null);
  let branch: string | undefined;
  let view = o.view;
  let sessionId = o.session.id;
  let mode = o.mode;
  const ctx: RunContext = { ...o.ctx };
  let editor: Editor = emptyEditor(o.session.items.flatMap((it) => (it.kind === "user" && !it.auto ? [it.command ?? it.text] : [])).slice(-200));
  // Text an editor put in the box to start with (the VS Code extension's `@file#L1-5`, docs/product/vscode.md); it is
  // taken out of the environment so the agent's commands don't see it.
  const prefill = process.env.NGTR_PREFILL?.replace(/[\r\n]+/g, " ").slice(0, 4000);
  delete process.env.NGTR_PREFILL;
  if (prefill && !o.task.trim()) editor = setText(editor, prefill);
  let scroll = 0;
  let note: string | null = null;
  let maxScroll = 0;
  let menu: (Menu & { pick: (i: number) => void; kind: "slash" | "pick" | "mention" | "palette" }) | null = null;
  /** What is typed into the Ctrl+P palette. */
  let paletteQuery = "";
  /** The side question being answered (/btw), stopped when its panel closes. */
  let side: AbortController | null = null;
  /** The project's files for @ completion, read once (and again on reload). */
  let files: string[] | null = null;
  /** A mouse report being read, key by key (readMouse in tui.ts). */
  let mouse: string | null = null;
  /** Text arriving inside a bracketed paste, until it ends. */
  let pasting: string | null = null;
  let panel: Screen["panel"] = null;
  let custom: CustomList | null = null;
  let plugins: LocalPlugin[] = [];
  let tick = 0;
  let startedAt = 0;
  /** When each session's running turn started, so a tab shows its own clock. */
  const started: Record<string, number> = {};
  /** The open sessions, one tab each; the current one is `sessionId`. */
  let tabs: string[] = [o.session.id];
  /** The /diff viewer while it is open. */
  let viewer: DiffView | null = null;
  /** When the leader key was pressed; the next key within 2 s is looked up after it. */
  let leaderAt = 0;
  /** The reply being waited for and since when; when our own model last answered (a GPU answering stays on a while). */
  let waitFor: { id: string; since: number; warm: boolean } | null = null;
  let answeredAt: { at: number; provider?: string } = { at: 0 };
  let drawn = false;
  /** Files waiting for the next message: `--file` ones and pasted images. */
  const pendingFiles: Attachment[] = [...o.files];
  /** Pictures whose name was deleted from the message; naming one again brings it back. */
  let goneFiles: Attachment[] = [];
  /** The message was `before` until the user changed it: its pictures go and come with their names. */
  const edited = (before: string) => {
    const { lost, back } = picturesAfterEdit(before, editor.text, pendingFiles, goneFiles);
    goneFiles = [...goneFiles.filter((a) => !back.includes(a) && !lost.some((b) => b.name === a.name)), ...lost];
    pendingFiles.splice(0, pendingFiles.length, ...pendingFiles.filter((a) => !lost.includes(a)), ...back);
  };
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** What is asked over the input box, one at a time: tool approvals and plugin questions. */
  type Asking = { q: Question; answer: (choice: number | "cancel") => void; session?: string; /** The question of the host's it puts to the user. */ of?: string };
  const queue: Asking[] = [];
  const asking = () => queue[0] ?? null;
  const guard = yesGuard();
  /** What of the question doesn't fit on the screen, as last drawn. */
  let hidden: Hidden | null = null;
  /** Pages through a question that doesn't fit; the first step goes to what was left out. */
  const page = (by: number) => {
    const q = asking()?.q;
    if (q?.kind !== "tool" || !hidden) return;
    q.at = Math.max(0, Math.min(hidden.last, q.at === undefined ? (by > 0 ? hidden.first : 0) : q.at + by));
    redraw();
  };

  const session = () => view.sessions[sessionId];
  const running = () => !!view.running[sessionId];

  const refreshCustom = () =>
    void o
      .call<CustomList>("code:custom")
      .then((c) => (custom = c))
      .catch(() => (custom = { skills: [], commands: [] }));
  const refreshPlugins = () =>
    void o
      .call<{ plugins: LocalPlugin[] }>("code:plugins", { ask: false })
      .then((r) => {
        plugins = r.plugins;
        redraw();
      })
      .catch(() => {});

  /** The wait line, as in the web app (lib/chat/wait-status.ts): "Connecting to the model…", "Starting the GPU…". */
  const waitLine = (items: readonly AgentItem[]): WaitStage | null => {
    const now = Date.now();
    const provider = o.models.find((m) => m.id === ctx.model)?.provider?.label;
    const pending = running() ? replyNotStarted(items) : null;
    if (!pending) {
      // The reply it waited for started: our model is warm for the next one.
      const started = waitFor && items.find((it) => it.id === waitFor!.id);
      if (started?.kind === "assistant" && (started.text || started.reasoning || started.drafting)) answeredAt = { at: now, provider };
      waitFor = null;
      return null;
    }
    if (waitFor?.id !== pending.id) waitFor = { id: pending.id, since: now, warm: now - answeredAt.at < WARM_MS && answeredAt.provider === provider };
    return pending.retry ? { title: pending.retry } : waitStage(now - waitFor.since, { provider, warm: waitFor.warm, reading: pending.reading });
  };

  const draw = () => {
    timer = null;
    const s = session();
    const a = asking();
    const screen: Screen = {
      project: o.project,
      root: ctx.project.root,
      branch,
      model: modelTitle({ id: ctx.model }),
      mode,
      sandbox: ctx.sandbox,
      plugins: plugins.filter((p) => p.approved).length,
      version: o.version,
      // Messages sent mid-turn and not yet taken show under the transcript until the turn takes or sends them.
      items: [...(s?.items ?? []), ...(view.running[sessionId]?.queue ?? [])],
      todos: s?.todos ?? [],
      editor,
      status: running() ? "working" : "idle",
      elapsed: startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0,
      wait: waitLine(s?.items ?? []),
      tick,
      scroll,
      note,
      question: a?.q ?? null,
      menu,
      panel,
      attached: pendingFiles.map((f) => f.name),
      tabs: tabs.map((id) => ({ title: view.sessions[id]?.title ?? "Session", current: id === sessionId, running: !!view.running[id], waiting: id !== sessionId && !!view.running[id]?.pending })),
      viewer,
    };
    let f = frame(screen, out.columns || 80, out.rows || 24);
    // Scrolled up, the lines read stay put as the transcript grows under them: `scroll` counts from the bottom.
    if (scroll && f.maxScroll > maxScroll) {
      scroll += f.maxScroll - maxScroll;
      f = frame({ ...screen, scroll }, out.columns || 80, out.rows || 24);
    }
    maxScroll = f.maxScroll;
    hidden = f.hidden;
    // A yes to what isn't all on the screen is one you go to yourself.
    if (hidden && a?.q.kind === "tool" && !a.q.chosen && a.q.selected !== a.q.choices.length - 1) {
      a.q.selected = a.q.choices.length - 1;
      f = frame({ ...screen, scroll }, out.columns || 80, out.rows || 24);
    }
    // Home, each line cleared to its end, then the cursor where the editor's is (hidden while a question is open).
    const cursor = f.cursor ? `\x1b[${f.cursor.row + 1};${f.cursor.col + 1}H\x1b[?25h` : "";
    if (a) guard.shown(a);
    out.write(`\x1b[?25l\x1b[H${f.lines.map((l) => `${paint(l, colors)}\x1b[K`).join("\r\n")}\x1b[J${cursor}`);
    drawn = true;
  };
  // Many events arrive while a reply streams: one frame per 30 ms at most.
  const redraw = () => {
    if (!timer) timer = setTimeout(draw, drawn ? 30 : 0);
  };
  // The spinner and the clock move while it works.
  const spin = setInterval(() => {
    if (!running()) return;
    tick++;
    redraw();
  }, 90);

  const ask = (q: Question, answer: Asking["answer"], session?: string, of?: string) => {
    queue.push({ q, answer, session, of });
    redraw();
  };
  const settle = (choice: number | "cancel") => {
    const a = queue.shift();
    a?.answer(choice);
    redraw();
  };

  const toolChoices = (t: ToolItem | undefined) => {
    const keeps = t && alwaysKeeps(t.name, t.args, t.onceOnly);
    if (!keeps) return ["Yes", "No"];
    return ["Yes", keeps === "command" ? say("yesAndDonTAsk") : keeps === "tool" ? say("yesAndDonTAskTool") : say("yesAndAllowAllEdits"), "No"];
  };

  const askPlugin: AskPlugin = (q) =>
    new Promise<boolean>((resolve) =>
      ask({ kind: "plugin", ...q, selected: 0 }, (c) => {
        resolve(c === 0);
        if (c === 0) refreshPlugins();
      }),
    );

  return new Promise<void>((resolve) => {
    let done = false;
    const quit = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      clearInterval(spin);
      if (browserWatch) clearInterval(browserWatch);
      o.setPluginAsker(null);
      o.setConfirmAsker(null);
      o.setPickAsker(null);
      while (queue.length) settle("cancel");
      unsubscribe();
      input.off("keypress", onKey);
      out.off("resize", redraw);
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      out.write(SCREEN_OFF);
      process.stderr.write(say("sessionSavedGoOnWith"));
      resolve();
    };

    // Attention: the terminal reports focus (mode 1004) where it can; without a report, announce what is worth it anyway.
    const watch = attentionWatcher();
    let focus: boolean | null = null;
    const unsubscribe = o.host.subscribe((ev) => {
      const was = running();
      view = applyEvent(view, ev);
      const a = ev.type === "run.changed" ? watch(ev.id, ev.run, view.sessions[ev.id]?.title ?? "") : null;
      if (a && (focus === null ? worthAnnouncing(a) : !focus)) {
        // OSC 9 is the notification iTerm2, WezTerm, kitty, Ghostty and Windows Terminal show; others ignore it.
        // eslint-disable-next-line no-control-regex -- control characters would end the escape sequence early
        if (o.attention.notify) out.write(`\x1b]9;${`${a.title}: ${a.body}`.replace(/[\x00-\x1f\x7f]/g, " ")}\x07`);
        if (o.attention.sound) out.write("\x07");
      }
      if (ev.type === "run.changed" && ev.run && !started[ev.id]) started[ev.id] = Date.now();
      if (ev.type === "run.changed" && !ev.run) delete started[ev.id];
      if (!was && running()) startedAt = Date.now();
      // A plugin turned on during the turn shows in the footer once the turn ends.
      if (was && !running()) refreshPlugins();
      askPending();
      // A new turn brings the view back to the bottom; while one streams, a view scrolled up stays where it is (draw).
      if (!was && running()) scroll = 0;
      redraw();
    });

    /** The current tab's tool approval, asked once; other tabs' wait (△ in the tab bar) until you switch to them. */
    const askPending = () => {
      // Answered elsewhere, or stopped: its question goes, so that what is pressed next isn't for it.
      for (let i = queue.length - 1; i >= 0; i--) {
        const a = queue[i];
        if (a.of && a.session && questionOf(view.running[a.session]?.pending) !== a.of) queue.splice(i, 1);
      }
      const pending = view.running[sessionId]?.pending;
      if (pending && !queue.some((a) => a.of)) {
        const of = questionOf(pending) ?? undefined;
        const sid = sessionId;
        const tool = waitingCall(session()?.items ?? [], pending);
        // The box is the question: what is typed goes to the commands' side (secrets.ts), then the call is answered.
        if (tool?.name === "request_secret") {
          const q: Extract<Question, { kind: "secret" }> = { kind: "secret", name: String(tool.args.name ?? ""), reason: String(tool.args.reason ?? ""), value: "" };
          const reply = (approval: Approval) => void o.host.handle({ type: "session.answer", id: sid, ask: pending.ask, approval });
          const askSecret = () =>
            ask(q, (c) => {
              if (c === "cancel") return reply("deny");
              void o.call("code:secret-offer", { project: ctx.project.id, session: sid, callId: tool.callId, name: tool.args.name, value: q.value }).then(
                () => reply("once"),
                (e: unknown) => {
                  q.error = e instanceof Error ? e.message : String(e);
                  askSecret();
                },
              ).finally(() => (q.value = ""));
            }, sid, of);
          askSecret();
          return;
        }
        const choices = toolChoices(tool);
        ask(
          { kind: "tool", tool, choices, selected: 0 },
          (c) => {
            const approval: Approval = c === "cancel" || c === choices.length - 1 ? "deny" : c === 0 ? "once" : "always";
            void o.host.handle({ type: "session.answer", id: sid, ask: pending.ask, approval });
          },
          sid,
          of,
        );
      }
    };

    const sendTurn = (text: string, extra: { command?: string; goal?: boolean; mode?: Mode; queue?: boolean; run?: CommandRun } = {}) => {
      note = null;
      if (extra.mode && extra.mode !== mode) setMode(extra.mode);
      if (running()) {
        // Sent mid-turn: added to the running turn, or with `queue` sent when it ends (docs/product/code.md#steering).
        void o.host.handle({ type: "session.steer", id: sessionId, text, ...(extra.queue ? { queue: true } : {}) });
        return;
      }
      startedAt = Date.now();
      const files = pendingFiles.splice(0);
      goneFiles = [];
      void mentionAttachments(text, ctx.project.root, files.map((f) => f.name))
        .then(({ attachments, errors }) => {
          if (errors.length) note = errors.join(" ");
          const all = [...files, ...attachments];
          return o.host.handle({ type: "session.send", id: sessionId, text, ctx, ...(all.length ? { attachments: all } : {}), ...(extra.command ? { command: extra.command } : {}), ...(extra.goal ? { goal: true } : {}), ...(extra.run && Object.keys(extra.run).length ? { run: extra.run } : {}) });
        })
        .catch((e: unknown) => {
          note = e instanceof Error ? e.message : String(e);
          redraw();
        });
    };

    const setMode = (m: Mode) => {
      mode = m;
      void o.host.handle({ type: "session.set", id: sessionId, set: { mode } });
    };

    const newSession = async () => {
      if (running()) await o.host.handle({ type: "session.stop", id: sessionId });
      return openNew(false);
    };

    /** A new session: in this tab (`/new`), or in a new tab beside it (the running one keeps running). */
    const openNew = async (tab: boolean) => {
      // This exact title, in every language: the host names the session by its first message while it has it.
      const s: CodeSession = { id: newId(), projectId: ctx.project.id, title: "New session", createdAt: Date.now(), updatedAt: Date.now(), items: [], todos: [], mode, model: ctx.model };
      await o.host.handle({ type: "session.create", session: s });
      tabs = tab ? [...tabs, s.id] : tabs.map((id) => (id === sessionId ? s.id : id));
      leaveSession();
      sessionId = s.id;
      scroll = 0;
      note = null;
      redraw();
    };

    /** /undo: the host's rewind to before the last message you typed; the message comes back into the box. */
    const undo = async () => {
      const s = session();
      if (running()) return void (note = say("stopTheRunningTurnFirst2"));
      const msg = s && lastUndoable(s.items);
      if (!s || !msg) return void (note = say("thereIsNothingToUndo"));
      let text: string;
      try {
        text = await o.host.handle({ type: "session.rewind", id: sessionId, itemId: msg.id, project: ctx.project });
        note = say("tookBackTheLastMessage");
      } catch (e) {
        // No checkpoint before it (checkpoints off) or another session working here: the conversation only.
        text = await o.host.handle({ type: "session.rewind", id: sessionId, itemId: msg.id, project: ctx.project, restore: "conversation" });
        note = say("tookBackTheConversationOnly", { value: e instanceof Error ? e.message : String(e) });
      }
      if (text && !editor.text) editor = setText(editor, text);
    };

    /** /redo: the host puts back what the last /undo (or rewind) took, the files too (lib/agent/host.ts redo). */
    const redo = async () => {
      if (running()) return void (note = say("stopTheRunningTurnFirst"));
      const s = session();
      if (!s?.redo) return void (note = say("nothingToRedoRedoPuts"));
      const back = s.items;
      let files: boolean;
      try {
        files = await o.host.handle({ type: "session.redo", id: sessionId, project: ctx.project });
      } catch (err) {
        return void (note = say("couldnTPutTheFiles", { value: err instanceof Error ? err.message : String(err) }));
      }
      const msg = lastUndoable(session()?.items ?? back);
      if (msg && editor.text === (msg.command ?? msg.text)) editor = emptyEditor(editor.history);
      note = files ? say("putBackTheMessageAnd") : say("putBackTheMessageThe");
    };

    /** /sessions: this folder's sessions, newest first; picking one switches to it (a running one keeps running). */
    const pickSession = () => {
      const list = sessionChoices(view.sessions, ctx.project.id);
      if (!list.length) return void (note = say("thereAreNoOtherSessions"));
      const now = Date.now();
      const ago = (t: number) => {
        const m = Math.round((now - t) / 60_000);
        return m < 1 ? say("justNow") : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
      };
      menu = {
        kind: "pick",
        title: say("labelSessions"),
        items: list.map((x) => ({
          label: x.title.replace(/\s+/g, " ").slice(0, 60) || say("newSession"),
          detail: `${ago(x.updatedAt)} · ${x.items.filter((it) => it.kind === "user" && !it.auto).length} msg`,
          hint: x.id === sessionId ? say("labelCurrent") : view.running[x.id] ? say("labelWorking") : undefined,
        })),
        selected: Math.max(0, list.findIndex((x) => x.id === sessionId)),
        pick: (i) => switchTo(list[i]),
      };
    };

    /** Questions about the tab being left wait for it (asked again when you come back). */
    const leaveSession = () => {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].session === sessionId) queue.splice(i, 1);
    };

    /**
     * Shows a session: its tab if it has one; else in this tab, or in a new tab when this one is still working so it
     * stays in view.
     */
    const switchTo = (s: CodeSession) => {
      if (s.id === sessionId) return;
      if (!tabs.includes(s.id)) tabs = running() ? [...tabs, s.id] : tabs.map((id) => (id === sessionId ? s.id : id));
      leaveSession();
      sessionId = s.id;
      startedAt = started[s.id] ?? 0;
      mode = s.mode;
      if (s.model) {
        const info = o.models.find((m) => m.id === s.model);
        ctx.model = s.model;
        if (info) ctx.modelInfo = info;
      }
      editor = emptyEditor(s.items.flatMap((it) => (it.kind === "user" && !it.auto ? [it.command ?? it.text] : [])).slice(-200));
      scroll = 0;
      note = say("session", { title: s.title });
      askPending();
    };

    /** Tabs: the next or previous one, or close this one (its session is kept; /sessions opens it again). */
    const cycleTab = (step: number) => {
      if (tabs.length < 2) return void (note = say("oneTabOpenCtrlX"));
      const next = view.sessions[tabs[(tabs.indexOf(sessionId) + step + tabs.length) % tabs.length]];
      if (next) switchTo(next);
    };
    const closeTab = () => {
      if (tabs.length < 2) return void (note = say("thisIsTheOnlyTab"));
      const at = tabs.indexOf(sessionId);
      const next = view.sessions[tabs[at === tabs.length - 1 ? at - 1 : at + 1]];
      const closing = sessionId;
      if (next) switchTo(next);
      tabs = tabs.filter((id) => id !== closing);
      note = view.running[closing] ? say("tabClosedItsTurnGoes") : say("tabClosedTheSessionIs");
    };

    /** /diff: the folder's changes against the last commit, untracked files too, in the viewer. */
    const openDiff = async (keep = false) => {
      const root = ctx.project.root;
      const git = (args: string[]) => projectGit(ctx.project, args, 15_000, [], {}, 32_000_000).then((r) => (r.code === 0 ? r.stdout : null), () => null);
      if ((await git(["rev-parse", "--is-inside-work-tree"]))?.trim() !== "true") return void (note = say("diffShowsGitSChanges"));
      const hasHead = (await git(["rev-parse", "--verify", "-q", "HEAD"])) !== null;
      const diff = await git(["diff", ...(hasHead ? ["HEAD"] : ["--cached"]), "--no-color", "--no-ext-diff", "-M", "--"]);
      if (diff === null) return void (note = say("gitDiffFailedInThis"));
      const files = parseUnifiedDiff(diff);
      const others = ((await git(["ls-files", "--others", "--exclude-standard", "-z"])) ?? "").split("\0").filter(Boolean).slice(0, 500);
      for (const f of others) {
        let text: string | null;
        try {
          const buf = readFileSync(path.join(root, f));
          text = buf.length <= 256 * 1024 && !buf.includes(0) ? buf.toString("utf8") : null;
        } catch {
          text = null;
        }
        files.push(untrackedFile(f, text));
      }
      const selected = keep && viewer ? Math.min(viewer.selected, Math.max(0, files.length - 1)) : 0;
      viewer = { files, selected, scroll: 0, focus: keep && viewer ? viewer.focus : "files" };
      menu = null;
      panel = null;
    };

    /** /theme: auto (follow the terminal) or a theme; picked themes are saved in ngtr.json. */
    const pickThemeMenu = () => {
      themes = loadThemes();
      const list = [{ name: "auto", description: say("followTheTerminalSBackground") }, ...themes.themes];
      menu = {
        kind: "pick",
        title: say("labelTheme"),
        items: list.map((t) => ({ label: t.name, detail: t.description, hint: t.name === prefs.theme ? say("labelCurrent") : undefined })),
        selected: Math.max(0, list.findIndex((t) => t.name === prefs.theme)),
        pick: (i) => {
          prefs = { ...prefs, theme: list[i].name };
          colors = themeColors(depth, process.env, prefs.theme, themes.themes, bgReply);
          const saved = savePrefs({ theme: prefs.theme });
          note = process.env.NGTR_THEME ? say("ngtrThemeIsSetSo", { NGTRTHEME: process.env.NGTR_THEME }) : saved ? say("themeSavedInNeuralgtrNgtr", { theme: prefs.theme }) : say("themeForThisRunNgtr", { theme: prefs.theme });
          drawn = false;
        },
      };
      if (themes.errors.length) note = themes.errors.join(" ");
    };

    /** Speaks another language from now on, saved in ngtr.json; it takes `--language`'s place in this run. */
    const setLanguage = async (language: Language) => {
      try {
        await useLanguage(language, null);
      } catch (e) {
        note = e instanceof Error ? e.message : String(e);
        return;
      }
      prefs = { ...prefs, language };
      const name = language === "auto" ? say("labelAutomatic") : LOCALE_NAMES[language];
      note = savePrefs({ language }) ? say("languageSavedInNeuralgtrNgtr", { name }) : say("languageForThisRunNgtr", { name });
      drawn = false;
    };

    /** /language: the menu, or `/language de` at once. */
    const pickLanguage = async (args: string) => {
      if (args) {
        const language = parseLanguage(args);
        if (language) return setLanguage(language);
        note = languageError();
        return;
      }
      const list: Language[] = ["auto", ...LOCALES];
      menu = {
        kind: "pick",
        title: say("labelLanguage"),
        items: list.map((l) => ({
          label: l === "auto" ? say("labelAutomatic") : LOCALE_NAMES[l],
          detail: l === "auto" ? say("followTheTerminalSLanguage", { name: LOCALE_NAMES[envLocale()] }) : l,
          hint: l === currentLanguage() ? say("labelCurrent") : undefined,
        })),
        selected: Math.max(0, list.indexOf(currentLanguage())),
        pick: (i) => void setLanguage(list[i]).then(redraw),
      };
    };

    /** /keys: the leader and every binding, from ngtr.json over the defaults. */
    const showKeys = () => {
      const lead = keyLabel(prefs.keymap.leader);
      const lines: Line[] = [
        [{ text: say("labelLeader"), style: "bold" }, { text: lead, style: "accent" }, { text: say("pressItThenTheKey"), style: "muted" }],
        [],
        ...prefs.keymap.bindings.map((b): Line => [{ text: `  ${b.label.padEnd(18)} `, style: "accent" }, { text: "line" in b.target ? b.target.line : `${actions()[b.target.action]}`, style: "muted" }]),
        [],
        [{ text: say("changeThemInNeuralgtrNgtr"), style: "faint" }],
        ...prefs.errors.map((e): Line => [{ text: e, style: "warn" }]),
      ];
      panel = { title: say("labelKeys"), lines };
    };

    /** What a key binding runs: an action, or a line as if typed. */
    const runTarget = (t: Target) => {
      if ("line" in t) return void run(t.line).then(redraw);
      switch (t.action) {
        case "palette":
          paletteQuery = "";
          menu = null;
          return openPalette();
        case "editor":
          return void openEditor();
        case "paste-image":
          return void clipboardImage().then((f) => (f ? attachImage(f) : ((note = say("thereSNoImageOn2")), redraw())));
        case "next-mode":
          setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
          note = `${modeLabel(mode)}: ${modeHelp(mode)}`;
          return;
        case "redraw":
          drawn = false;
          out.write("\x1b[2J");
          return;
        case "scroll-up":
          scroll = Math.min(maxScroll, scroll + Math.max(1, (out.rows || 24) - 10));
          return;
        case "scroll-down":
          scroll = Math.max(0, scroll - Math.max(1, (out.rows || 24) - 10));
          return;
        case "tab-new":
          return void openNew(true).then(redraw);
        case "tab-next":
          return cycleTab(1);
        case "tab-prev":
          return cycleTab(-1);
        case "tab-close":
          return closeTab();
      }
    };

    /** /btw: a side question about the session, answered by its model in a panel without tools; not added to it. */
    const sideQuestion = (question: string) => {
      if (!question) return void (note = say("btwQuestionAskAboutThe"));
      side?.abort();
      const ctl = new AbortController();
      side = ctl;
      let answer = "";
      const show = (status: string) => {
        if (side !== ctl) return;
        const width = Math.max(20, (out.columns || 80) - 6);
        panel = { title: say("sideQuestion", { status }), lines: [[{ text: question, style: "muted" }], [], ...(answer ? markdown(answer, width, "", { streaming: status !== "" }) : [[{ text: "…", style: "faint" as const }]])] };
        redraw();
      };
      show(" · answering");
      const messages = sideQuestionMessages(identityBlock(ctx.modelInfo ?? ctx.model, "code", "ngtr"), sessionAsMessages(session()?.items ?? []), "", question);
      void streamCompletion(
        { model: ctx.model, messages, max_tokens: SIDE_MAX_TOKENS, chat_template_kwargs: { enable_thinking: false } },
        {
          onDelta: (t) => {
            answer += t;
            show(" · answering");
          },
          onRestart: () => (answer = ""),
          onFinish: () => show(""),
        },
        ctl.signal,
      ).catch((e: unknown) => {
        if (ctl.signal.aborted) return;
        answer = say("couldnTAnswer", { answer, value: e instanceof Error ? e.message : String(e) });
        show("");
      });
    };

    /** Ctrl+P: every command and a few actions, filtered by what is typed; Enter runs the one picked. */
    const openPalette = () => {
      const commands = [...slashCommands(custom).filter((c) => !tuiCommands().some((t) => t.name === c.name)), ...tuiCommands()].filter((c) => !APP_ONLY.has(c.name));
      const entries = [
        ...commands.map((c) => ({ label: `/${c.name}`, detail: c.description, hint: c.kind === "skill" ? "skill" : c.kind === "command" ? "command" : undefined, go: () => (c.hint ? void (editor = setText(editor, `/${c.name} `)) : void run(`/${c.name}`).then(redraw)) })),
        { label: say("editTheMessageInEditor"), detail: "Ctrl+G", go: () => void openEditor() },
        { label: say("attachTheClipboardSImage"), detail: "Ctrl+V", go: () => void clipboardImage().then((f) => (f ? attachImage(f) : ((note = say("thereSNoImageOn2")), redraw()))) },
        { label: say("nextPermissionMode"), detail: "Shift+Tab", go: () => setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]) },
      ];
      const found = filterPalette(entries, paletteQuery);
      menu = {
        kind: "palette",
        title: say("commands", { paletteQuery }),
        items: found.length ? found : [{ label: say("nothingMatches"), detail: say("backspaceToChangeWhatYou") }],
        selected: menu?.kind === "palette" ? Math.min(menu.selected, Math.max(0, found.length - 1)) : 0,
        pick: (i) => found[i]?.go(),
      };
    };

    const pickModel = () => {
      const list = o.models.length ? o.models : [{ id: ctx.model } as ModelInfo];
      menu = {
        kind: "pick",
        title: say("labelModel"),
        items: list.map((m) => ({ label: modelTitle(m), detail: [m.provider?.label, m.context_length ? `${shortTokens(m.context_length)} context` : ""].filter(Boolean).join(" · ") || undefined, hint: m.id === ctx.model ? say("labelCurrent") : undefined })),
        selected: Math.max(0, list.findIndex((m) => m.id === ctx.model)),
        pick: (i) => {
          const m = list[i];
          ctx.model = m.id;
          ctx.modelInfo = m;
          ctx.contextTokens = m.context_length ?? ctx.contextTokens;
          void o.host.handle({ type: "session.set", id: sessionId, set: { model: m.id } });
          note = say("model", { value: modelTitle(m) });
        },
      };
    };

    const pickMode = () => {
      menu = {
        kind: "pick",
        title: say("permissionMode"),
        items: MODES.map((m) => ({ label: modeLabel(m), detail: modeHelp(m), hint: m === mode ? say("labelCurrent") : undefined })),
        selected: MODES.indexOf(mode),
        pick: (i) => setMode(MODES[i]),
      };
    };

    const showPlugins = async () => {
      const r = await o.call<{ plugins: LocalPlugin[] }>("code:plugins", { project: ctx.project.id, ask: false }).catch(() => ({ plugins: [] as LocalPlugin[] }));
      plugins = r.plugins;
      const lines: Line[] = r.plugins.length
        ? r.plugins.flatMap((p): Line[] => [
            [
              { text: p.approved ? "● " : "○ ", style: p.approved ? "ok" : "muted" },
              { text: p.name, style: "bold" },
              { text: `${p.version ? ` ${p.version}` : ""} · ${p.scope === "project" ? "this project" : "yours"}${p.approved ? "" : " · off"}`, style: "muted" },
            ],
            ...(p.description ? [[{ text: `  ${p.description}`, style: "muted" as const }]] : []),
            ...(p.points.length ? [[{ text: `  hooks: ${p.points.join(", ")}`, style: "faint" as const }]] : []),
            ...(p.error ? [[{ text: `  ${p.error}`, style: "error" as const }]] : []),
            [],
          ])
        : [[{ text: say("noPluginsPutOneIn"), style: "muted" }], []];
      lines.push([{ text: say("aPluginThatIsOff"), style: "faint" }]);
      panel = { title: say("labelPlugins"), lines };
      redraw();
    };

    /**
     * The link to the user's own browser (the extension, docs/product/browser-extension.md#connecting-the-desktop-app-and-ngtr): who is
     * connected, or a code to type into the extension. Kept current while it shows, so it says Connected once it is.
     */
    let browserWatch: ReturnType<typeof setInterval> | null = null;
    const showBrowser = async (pair: boolean) => {
      const render = (s: BrowserLinkStatus): Line[] => {
        const lines: Line[] = [];
        for (const b of s.connected) lines.push([{ text: "● ", style: "ok" }, { text: `${b.browser}`, style: "bold" }, { text: say("connectedExtension", { version: b.version }), style: "muted" }]);
        if (s.error) lines.push([{ text: s.error, style: "error" }]);
        if (s.pairing) {
          const left = Math.max(0, Math.round((s.pairing.expires - Date.now()) / 60_000));
          lines.push(
            ...(s.connected.length ? [[] as Line] : []),
            [{ text: say("connectYourBrowser"), style: "bold" }],
            [{ text: "  1  ", style: "accent" }, { text: say("installTheNeuralgtrExtensionIn"), style: "muted" }],
            [{ text: "  2  ", style: "accent" }, { text: say("clickItsToolbarButtonThen"), style: "muted" }],
            [],
            [{ text: `       ${s.pairing.code}`, style: "heading" }],
            [],
            [{ text: say("theCodeWorksOnceFor", { minutes: left < 1 ? 0 : left }), style: "faint" }],
          );
        } else if (s.connected.length) {
          lines.push([], [{ text: say("askForSomethingInYour"), style: "muted" }]);
        } else if (s.paired) {
          lines.push([{ text: "○ ", style: "muted" }, { text: say("yourBrowserIsnTConnected"), style: "muted" }], [], [{ text: say("browserPairConnectsABrowser"), style: "faint" }]);
        }
        lines.push([], [{ text: say("theExtensionAsksYouBefore"), style: "faint" }]);
        return lines;
      };
      const first = await o.host.handle(pair ? { type: "browser.pair" } : { type: "browser.status" });
      panel = { title: say("labelBrowser"), lines: render(first) };
      if (browserWatch) clearInterval(browserWatch);
      browserWatch = setInterval(() => {
        if (panel?.title !== "Browser") {
          clearInterval(browserWatch!);
          browserWatch = null;
          return;
        }
        void o.host.handle({ type: "browser.status" }).then((s) => {
          if (panel?.title === "Browser") panel = { title: say("labelBrowser"), lines: render(s) };
          redraw();
        });
      }, 1000);
      redraw();
    };

    /** `!command`: run in the project like the agent's commands (sandbox, hooks, policy); the output joins the next message. */
    const runShell = async (command: string) => {
      if (!command) {
        note = say("commandRunsItInThe");
        return;
      }
      note = say("running", { command });
      redraw();
      const r = await o
        .call<{ output: string; exitCode?: number }>("code:tool", { project: ctx.project.id, name: "run_command", args: { command } })
        .catch((e: unknown) => ({ output: say("error", { value: e instanceof Error ? e.message : String(e) }), exitCode: 1 }));
      pendingFiles.push(shellAttachment(command, r.output, r.exitCode));
      note = null;
      const lines: Line[] = r.output.trimEnd().split("\n").slice(-200).map((l) => [{ text: l, style: "code" as const }]);
      if (r.exitCode) lines.push([{ text: say("exitCode", { exitCode: r.exitCode }), style: "error" }]);
      lines.push([], [{ text: say("thisOutputGoesWithYour"), style: "faint" }]);
      panel = { title: `$ ${command}`, lines };
    };

    /** Ctrl+G: the message in $VISUAL or $EDITOR, in a file; what is saved there comes back into the box. */
    const openEditor = async () => {
      const cmd = process.env.VISUAL || process.env.EDITOR || (process.platform === "win32" ? "notepad" : "vi");
      const file = path.join(os.tmpdir(), `ngtr-message-${process.pid}.md`);
      writeFileSync(file, editor.text, { mode: 0o600 });
      input.off("keypress", onKey);
      if (input.isTTY) input.setRawMode(false);
      out.write(SCREEN_OFF);
      // A shell runs it, so EDITOR="code --wait" works; the file name is quoted.
      const code = await new Promise<number>((resolve) => spawn(`${cmd} "${file}"`, { shell: true, stdio: "inherit" }).on("exit", (c) => resolve(c ?? 1)).on("error", () => resolve(127)));
      const text = existsSync(file) ? readFileSync(file, "utf8").replace(/\s+$/, "") : editor.text;
      rmSync(file, { force: true });
      if (input.isTTY) input.setRawMode(true);
      input.resume();
      input.on("keypress", onKey);
      out.write(SCREEN_ON);
      drawn = false;
      if (code === 0) {
        const before = editor.text;
        editor = setText(editor, text);
        edited(before);
      } else note = say("endedWithTheMessageIs", { cmd, code: String(code), missing: code === 127 ? "yes" : "no" });
      updateMenus();
      draw();
    };

    const attachImage = async (file: string) => {
      try {
        // Named in the message where the cursor is, as in the app (web/src/lib/chat/image-mentions.ts).
        const used = [...pendingFiles, ...(session()?.items ?? []).flatMap((it) => (it.kind === "user" ? (it.attachments ?? []) : []))].map((f) => f.name);
        const clipboard = path.basename(file).startsWith("ngtr-paste-");
        const a = await fileAttachment(resolvePath(ctx.project.root, file), pictureName(clipboard ? "image.png" : path.basename(file), "", used));
        pendingFiles.push(a);
        const put = insertMentions(editor.text, editor.cursor, editor.cursor, [a.name]);
        editor = { ...editor, text: put.text, cursor: put.cursor, browse: null };
        note = say("attachedItGoesWithYour", { name: a.name });
      } catch (e) {
        note = e instanceof Error ? e.message : String(e);
      }
      redraw();
    };

    /** The end of a paste: one image file's path is attached; anything else goes into the box, line breaks kept. */
    const pasted = (t: string) => {
      const img = pastedImagePath(t);
      if (img && existsSync(resolvePath(ctx.project.root, img))) return void attachImage(img);
      const clean = cleanPaste(t);
      const before = editor.text;
      editor = { ...editor, text: editor.text.slice(0, editor.cursor) + clean + editor.text.slice(editor.cursor), cursor: editor.cursor + clean.length, browse: null };
      edited(before);
    };

    /** Runs a typed line: a slash command, a `!` command, or a message. */
    const run = async (text: string, queue = false) => {
      if (text.startsWith("!")) return runShell(text.slice(1).trim());
      const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text);
      const name = m?.[1].toLowerCase();
      const args = (m?.[2] ?? "").trim();
      switch (name) {
        case "exit":
        case "quit":
          return quit();
        case "help":
          panel = { title: say("labelHelp"), lines: helpLines() };
          return;
        case "model":
          return pickModel();
        case "mode":
          if (args && MODES.includes(args as Mode)) return setMode(args as Mode);
          return pickMode();
        case "plugins":
          return showPlugins();
        case "browser": {
          // With a task it is the browser skill (below); alone it connects the browser, or says who is connected.
          if (args && args !== "pair") break;
          const s = await o.host.handle({ type: "browser.status" });
          return showBrowser(args === "pair" || !s.connected.length);
        }
        case "phone":
          panel = { title: say("labelPhones"), lines: await o.phone(args) };
          return;
        case "share":
          panel = { title: say("labelShare"), lines: await o.share(sessionId, args) };
          return;
        case "clear":
          return newSession();
        case "undo":
          return undo();
        case "redo":
          return redo();
        case "sessions":
          return pickSession();
        case "diff":
          return openDiff();
        case "theme":
          return pickThemeMenu();
        case "language":
          return pickLanguage(args);
        case "keys":
          return showKeys();
        case "btw":
          return sideQuestion(args);
        case "approve": {
          const last = session()?.items.findLast((it) => it.kind === "plan");
          if (!last || last.kind !== "plan" || last.status !== "proposed") {
            note = say("thereIsNoProposedPlan");
            return;
          }
          if (mode === "plan") setMode("auto-edit");
          startedAt = Date.now();
          void o.host.handle({ type: "session.approve-plan", id: sessionId, ctx }).catch((e: unknown) => (note = e instanceof Error ? e.message : String(e)));
          return;
        }
      }
      const action = name ? parseCommand(text, custom) : null;
      if (!action) return sendTurn(text, { queue });
      switch (action.kind) {
        case "send":
          return sendTurn(action.text, { mode: action.mode });
        case "mode":
          setMode(action.mode);
          note = `${modeLabel(action.mode)}: ${modeHelp(action.mode)}`;
          return;
        case "compact":
          startedAt = Date.now();
          void o.host
            .handle({ type: "session.compact", id: sessionId, ctx })
            .then((folded) => (note = folded ? null : say("compactNothing")), (e: unknown) => (note = e instanceof Error ? e.message : String(e)))
            .finally(redraw);
          return;
        case "goal":
          if (!action.objective) {
            note = say("goalGoalItKeepsWorking");
            return;
          }
          return sendTurn(action.objective, { goal: true, command: text });
        case "new":
          return newSession();
        case "skill": {
          const built = builtInSkill(action.name, custom);
          const body = built
            ? built.body
            : await o
                .call<{ output: string }>("code:tool", { project: ctx.project.id, name: "skill", args: { name: action.name } })
                .then((r) => r.output)
                .catch(() => "");
          if (!body) {
            note = say("couldnTLoadTheSkill", { name: action.name });
            return;
          }
          return sendTurn(skillMessage(action.name, body, action.args), { command: text });
        }
        case "custom": {
          // Filled, its !`…` blocks run and its front matter read on the host side (local-calls.ts: a project's blocks
          // are refused, since the terminal has no approval dialog); the front matter goes with the turn as `run`.
          try {
            const { prompt, ...run } = await o.call<{ prompt: string } & CommandRun>("code:command-run", { project: ctx.project.id, name: action.name, args: action.args });
            return sendTurn(prompt, { command: text, run });
          } catch (e) {
            note = e instanceof Error ? e.message : say("couldnTRunTheCommand", { name: action.name });
            return;
          }
        }
        default:
          note = say("worksInTheAppS", { name: name ?? "" });
      }
    };

    /** The @ menu: the project's files matching the @word the cursor is in. */
    const updateMentionMenu = (): boolean => {
      const at = files && mentionAt(editor.text, editor.cursor);
      if (!at || !files) return false;
      const found = matchFiles(files, at.query, 50);
      if (!found.length) return false;
      menu = {
        kind: "mention",
        title: say("labelFiles"),
        items: found.map((f) => ({ label: f })),
        selected: menu?.kind === "mention" ? Math.min(menu.selected, found.length - 1) : 0,
        pick: (i) => {
          const done = completeMention(editor.text, editor.cursor, at.start, found[i]);
          editor = { ...editor, ...done, browse: null };
        },
      };
      return true;
    };

    const updateMenus = () => {
      if (menu?.kind === "pick" || menu?.kind === "palette") return;
      if (!updateMentionMenu()) updateSlashMenu();
    };

    /** The / menu follows what is typed while it is a lone /word. */
    const updateSlashMenu = () => {
      if (menu?.kind === "pick" || menu?.kind === "palette") return;
      const all = [...slashCommands(custom).filter((c) => !APP_ONLY.has(c.name) && !tuiCommands().some((t) => t.name === c.name)), ...tuiCommands()];
      const found = matchCommands(editor.text, all);
      if (!found.length) {
        menu = null;
        return;
      }
      const selected = menu?.kind === "slash" ? Math.min(menu.selected, found.length - 1) : 0;
      menu = {
        kind: "slash",
        items: found.map((c) => ({ label: `/${c.name}`, detail: c.description, hint: c.kind === "skill" ? (c.source === "built-in" ? "skill" : `${c.source} skill`) : c.kind === "command" ? "command" : undefined })),
        selected,
        pick: (i) => {
          const c = found[i];
          editor = setText(editor, `/${c.name}${c.hint ? " " : ""}`);
        },
      };
    };

    const onKey = (typed: string | undefined, key: Key | undefined) => {
      const k: Key = key ?? { sequence: typed };
      if (k.sequence === "\x1b[I" || k.sequence === "\x1b[O") {
        focus = k.sequence === "\x1b[I";
        return;
      }
      const m = readMouse(mouse, k);
      mouse = m.pending;
      if (m.consumed) {
        // The wheel scrolls what is open: a diff in /diff, else the transcript (under a question, the question).
        const by = m.wheel === "up" ? -3 : m.wheel === "down" ? 3 : 0;
        if (!by) return;
        if (asking()) return page(by);
        const f = viewer?.files[viewer.selected];
        if (viewer && f) viewer = { ...viewer, scroll: Math.min(Math.max(0, f.rows.length - 1), Math.max(0, viewer.scroll + by)) };
        else if (!viewer) scroll = Math.min(maxScroll, Math.max(0, scroll - by));
        return redraw();
      }
      if (k.name === "paste-start") {
        pasting = "";
        return;
      }
      if (pasting !== null) {
        if (k.name !== "paste-end") {
          pasting += typed ?? (k.name === "return" || k.name === "enter" ? "\n" : "");
          return;
        }
        const t = pasting;
        pasting = null;
        const box = asking()?.q;
        if (box?.kind === "secret") box.value += t.trim();
        else if (!box && !panel) pasted(t);
        updateMenus();
        return redraw();
      }
      const a = asking();
      if (a?.q.kind === "secret") {
        const q = a.q;
        if (k.name === "escape" || (k.ctrl && k.name === "c")) settle("cancel");
        else if (k.name === "return" || k.name === "enter") {
          if (q.value.trim()) settle(0);
        } else if (k.ctrl && k.name === "u") q.value = "";
        else if (k.name === "backspace") q.value = q.value.slice(0, -1);
        else if (typed && typed >= " " && !k.ctrl && !k.meta) q.value += typed;
        redraw();
        return;
      }
      if (a) {
        const n = a.q.kind === "tool" || a.q.kind === "pick" ? a.q.choices.length : 2;
        const c = (typed ?? "").toLowerCase();
        const pick = (i: number) => {
          // Not drawn yet, it is new all the same.
          guard.shown(a);
          if (guard.takes(i === n - 1 && a.q.kind !== "pick" ? "deny" : "once")) settle(i);
        };
        if (k.name === "pagedown" || k.name === "pageup") return page((k.name === "pagedown" ? 1 : -1) * (hidden?.page ?? 0));
        if (a.q.kind === "tool" && ["left", "right", "up", "down", "tab"].includes(k.name ?? "")) a.q.chosen = true;
        if (k.name === "left" || k.name === "up" || (k.name === "tab" && k.shift)) a.q.selected = (a.q.selected + n - 1) % n;
        else if (k.name === "right" || k.name === "down" || k.name === "tab") a.q.selected = (a.q.selected + 1) % n;
        else if (k.name === "return" || k.name === "enter") pick(a.q.selected);
        else if (k.name === "escape" || (k.ctrl && k.name === "c")) settle("cancel");
        else if (a.q.kind === "tool" && c === "y") pick(0);
        else if (a.q.kind === "tool" && c === "a" && n === 3) pick(1);
        else if (c === "n") settle(n - 1);
        else if ((a.q.kind === "confirm" || a.q.kind === "plugin") && c === "y") pick(0);
        else if (/^[1-9]$/.test(c) && Number(c) <= n) pick(Number(c) - 1);
        redraw();
        return;
      }
      if (viewer) {
        const v = viewer;
        const f = v.files[v.selected];
        const page = Math.max(1, (out.rows || 24) - 14);
        const wide = (out.columns || 80) >= 80;
        if (k.name === "escape" || typed === "q" || (k.ctrl && k.name === "c")) {
          if (!wide && v.focus === "diff" && k.name === "escape") v.focus = "files";
          else viewer = null;
        } else if (k.name === "up" && (wide || v.focus === "files")) viewer = { ...v, selected: Math.max(0, v.selected - 1), scroll: 0 };
        else if (k.name === "down" && (wide || v.focus === "files")) viewer = { ...v, selected: Math.min(v.files.length - 1, v.selected + 1), scroll: 0 };
        else if (k.name === "return" || k.name === "enter") viewer = { ...v, focus: "diff" };
        else if (f && (k.name === "pagedown" || typed === " " || (k.name === "down" && v.focus === "diff"))) viewer = { ...v, scroll: Math.min(Math.max(0, f.rows.length - 1), v.scroll + (k.name === "down" ? 1 : page)) };
        else if (k.name === "pageup" || (k.name === "up" && v.focus === "diff")) viewer = { ...v, scroll: Math.max(0, v.scroll - (k.name === "up" ? 1 : page)) };
        else if (typed === "r") void openDiff(true).then(redraw);
        redraw();
        return;
      }
      // The leader key, then a key bound after it (cli/prefs.ts); the leader waits 2 seconds.
      if (leaderAt && !panel && !menu) {
        const fresh = Date.now() - leaderAt < 2000;
        leaderAt = 0;
        note = null;
        const b = fresh ? bindingFor(prefs.keymap, true, k, typed) : null;
        if (b) {
          runTarget(b.target);
          return redraw();
        }
        if (fresh && k.name !== "escape") {
          note = say("thenThatKeyDoesNothing", { value: keyLabel(prefs.keymap.leader) });
          return redraw();
        }
      }
      if (!panel && !menu && matches(prefs.keymap.leader, k, typed)) {
        leaderAt = Date.now();
        const short = prefs.keymap.bindings.filter((b) => b.leader).slice(0, 8).map((b) => `${b.key.name} ${"line" in b.target ? b.target.line : b.target.action}`);
        note = `${keyLabel(prefs.keymap.leader)} … ${short.join(" · ")}`;
        return redraw();
      }
      if (!panel && !menu) {
        const b = bindingFor(prefs.keymap, false, k, typed);
        if (b) {
          runTarget(b.target);
          return redraw();
        }
      }
      if (panel) {
        if (k.name === "escape" || k.name === "return" || k.name === "q" || (k.ctrl && k.name === "c")) {
          panel = null;
          side?.abort();
          side = null;
        }
        redraw();
        return;
      }
      if (menu?.kind === "palette" && !k.ctrl && !k.meta && k.name !== "up" && k.name !== "down" && k.name !== "escape" && k.name !== "return" && k.name !== "enter" && k.name !== "tab") {
        if (k.name === "backspace") paletteQuery = paletteQuery.slice(0, -1);
        else if (typed && typed >= " ") paletteQuery += typed;
        openPalette();
        return redraw();
      }
      if (menu) {
        if (k.name === "up") {
          menu.selected = (menu.selected + menu.items.length - 1) % menu.items.length;
          return redraw();
        }
        if (k.name === "down") {
          menu.selected = (menu.selected + 1) % menu.items.length;
          return redraw();
        }
        if (k.name === "escape") {
          menu = null;
          if (editor.text.startsWith("/")) editor = setText(editor, "");
          return redraw();
        }
        if (k.name === "tab" && !k.shift && menu.kind !== "pick") {
          menu.pick(menu.selected);
          menu = null;
          if (editor.text.startsWith("/")) updateSlashMenu();
          return redraw();
        }
        if (k.name === "return" || k.name === "enter") {
          const m = menu;
          menu = null;
          m.pick(m.selected);
          // A command picked from the / menu runs at once unless it takes something after it.
          if (m.kind === "slash" && !editor.text.endsWith(" ")) {
            const r = editor.text.trim();
            editor = emptyEditor([...editor.history, r].slice(-200));
            void run(r).then(redraw);
          }
          return redraw();
        }
      }
      if (k.ctrl && k.name === "c") {
        if (running()) void o.host.handle({ type: "session.stop", id: sessionId });
        else if (editor.text) {
          const before = editor.text;
          editor = emptyEditor(editor.history);
          edited(before);
        } else return quit();
      } else if (k.ctrl && k.name === "d") {
        if (!editor.text) return quit();
      } else if (k.name === "escape") {
        if (running()) {
          void o.host.handle({ type: "session.stop", id: sessionId });
          note = "Stopped.";
        } else note = null;
      } else if (k.ctrl && k.name === "g") {
        return void openEditor();
      } else if (k.ctrl && k.name === "p") {
        paletteQuery = "";
        menu = null;
        openPalette();
        return redraw();
      } else if (k.ctrl && k.name === "v") {
        void clipboardImage().then((file) => {
          if (file) return attachImage(file);
          note = say("thereSNoImageOn");
          redraw();
        });
      } else if (k.ctrl && k.name === "l") {
        drawn = false;
        out.write("\x1b[2J");
      } else if (k.name === "pageup") scroll = Math.min(maxScroll, scroll + Math.max(1, (out.rows || 24) - 10));
      else if (k.name === "pagedown") scroll = Math.max(0, scroll - Math.max(1, (out.rows || 24) - 10));
      else if (k.name === "tab" && k.shift) {
        setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);
        note = `${modeLabel(mode)}: ${modeHelp(mode)}`;
      } else if (k.name === "return" || k.name === "enter") {
        const text = editor.text.trim();
        if (text) {
          editor = emptyEditor(editor.history.at(-1) === text ? editor.history : [...editor.history, text].slice(-200));
          scroll = 0;
          // Alt+Enter while it works: send when this turn ends instead of joining it.
          void run(text, !!k.meta && running()).then(redraw);
        }
      } else {
        const before = editor.text;
        editor = edit(editor, k, typed);
        edited(before);
        if (note && editor.text) note = null;
      }
      updateMenus();
      redraw();
    };

    if (input.isTTY) input.setRawMode(true);
    input.resume();
    // However the process ends, the terminal comes back as it was.
    process.once("exit", () => !done && out.write(SCREEN_OFF));
    void projectGit(ctx.project, ["rev-parse", "--abbrev-ref", "HEAD"], 2000).then((r) => {
      if (r.code !== 0 || done) return;
      branch = r.stdout.trim() || undefined;
      redraw();
    }, () => undefined);
    // Ask the terminal its background before keys are read, so the answer isn't taken for typing.
    void terminalBackground(input, out, colors).then((reply) => {
      if (done) return;
      bgReply = reply;
      colors = themeColors(depth, process.env, prefs.theme, themes.themes, reply);
      readline.emitKeypressEvents(input);
      input.on("keypress", onKey);
      out.on("resize", redraw);
      // Alternate screen, focus reports, bracketed paste (a pasted image path is attached, not typed) and the wheel.
      out.write(SCREEN_ON);
      void projectFiles(ctx.project).then((f) => (files = f));
      o.setPluginAsker(askPlugin);
      o.setConfirmAsker((title, text) => new Promise<boolean>((resolve) => ask({ kind: "confirm", title, text, selected: 0 }, (c) => resolve(c === 0))));
      // Starts on the last answer (the "no"), so a stray Enter lets nothing in.
      o.setPickAsker((title, text, choices) => new Promise<number | null>((resolve) => ask({ kind: "pick", title, text, choices, selected: choices.length - 1 }, (c) => resolve(c === "cancel" || c === choices.length - 1 ? null : c))));
      o.onPhonePaired((name) => {
        panel = { title: say("labelPhones"), lines: [[{ text: "● ", style: "ok" }, { text: pairedText(name) }]] };
        redraw();
      });
      refreshCustom();
      refreshPlugins();
      o.onReload(() => {
        prefs = loadPrefs();
        void useLanguage(prefs.language).then(redraw);
        themes = loadThemes();
        colors = themeColors(depth, process.env, prefs.theme, themes.themes, bgReply);
        void projectFiles(ctx.project).then((f) => (files = f));
        refreshCustom();
        refreshPlugins();
        note = say("reloadedModelsSkillsCommandsAnd");
        redraw();
      });
      // What's new, once per version (cli/whats-new.ts); and anything wrong in ngtr.json or the themes.
      const fresh = whatsNew(o.version, prefs.seenVersion, Object.keys(view.sessions).length > 1 || o.session.items.length > 0);
      if (fresh) panel = { title: say("whatSNewInNgtr", { version: o.version }), lines: fresh.map((l): Line => [{ text: "• ", style: "accent" }, { text: l }]) };
      if (prefs.seenVersion !== o.version) savePrefs({ seenVersion: o.version });
      const problems = [...prefs.errors, ...themes.errors];
      if (problems.length) note = problems.join(" ");
      if (o.task.trim()) void run(o.task.trim());
      draw();
    });
  });
}

/**
 * The terminal's answer to OSC 11 (its background colour), or null: skipped when NGTR_THEME says the theme, colour is
 * off or this isn't a terminal; terminals that don't answer are given 150 ms.
 */
function terminalBackground(input: NodeJS.ReadStream, out: NodeJS.WriteStream, colors: Colors): Promise<string | null> {
  if (process.env.NGTR_THEME || colors.depth === "none" || !input.isTTY || !out.isTTY) return Promise.resolve(null);
  return new Promise((resolve) => {
    let reply = "";
    const finish = (r: string | null) => {
      clearTimeout(timer);
      input.off("data", onData);
      resolve(r);
    };
    const onData = (d: Buffer) => {
      reply += d.toString("latin1");
      if (reply.includes("\x07") || reply.includes("\x1b\\")) finish(reply);
    };
    const timer = setTimeout(() => finish(null), 150);
    input.on("data", onData);
    out.write("\x1b]11;?\x1b\\");
  });
}
