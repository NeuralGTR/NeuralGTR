/**
 * `ngtr`'s full-screen interface (docs/product/desktop.md#the-full-screen-interface), the driver: it reads keys in raw
 * mode, keeps the editor and scroll state, answers approvals, and draws `frame` (tui.ts) on the terminal's alternate
 * screen whenever the session or the editor changes. The terminal is put back as it was however ngtr ends.
 */

import readline from "node:readline";

import type { AgentHost } from "@/lib/agent/host";
import type { AgentItem } from "@/lib/agent/loop";
import { applyEvent, type Approval, type CodeSession, type HostView, type RunContext } from "@/lib/agent/protocol";
import type { Mode } from "@/lib/agent/tools";

import { edit, emptyEditor, frame, submit, type Editor, type Key, type Screen } from "./tui.js";

const MODES: Mode[] = ["ask", "auto-edit", "full-auto", "plan"];

export interface TuiOptions {
  host: AgentHost;
  view: HostView;
  session: CodeSession;
  ctx: RunContext;
  project: string;
  mode: Mode;
  /** A first message given on the command line. */
  task: string;
}

export function runTui(o: TuiOptions): Promise<void> {
  const out = process.stdout;
  const input = process.stdin;
  let view = o.view;
  let mode = o.mode;
  let editor: Editor = emptyEditor(o.session.items.flatMap((it) => (it.kind === "user" && !it.auto ? [it.command ?? it.text] : [])).slice(-200));
  let scroll = 0;
  let note: string | null = null;
  let maxScroll = 0;
  let asking: { tool: Extract<AgentItem, { kind: "tool" }> | undefined; resolve: (a: Approval) => void } | null = null;
  let drawn = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const session = () => view.sessions[o.session.id];
  const running = () => !!view.running[o.session.id];

  const draw = () => {
    timer = null;
    const s = session();
    const screen: Screen = {
      project: o.project,
      model: o.ctx.model,
      mode,
      sandbox: o.ctx.sandbox,
      items: s?.items ?? [],
      editor,
      status: asking ? { ask: `${asking.tool?.name ?? "a tool call"} ${String(asking.tool?.args.command ?? asking.tool?.args.path ?? "").slice(0, 60)}`.trim() } : running() ? "working" : "idle",
      scroll,
      note,
    };
    const f = frame(screen, out.columns || 80, out.rows || 24);
    maxScroll = f.maxScroll;
    // Home, each line cleared to its end, then the cursor where the editor's is.
    out.write(`\x1b[?25l\x1b[H${f.lines.map((l) => `${l}\x1b[K`).join("\r\n")}\x1b[J\x1b[${f.cursor.row + 1};${f.cursor.col + 1}H\x1b[?25h`);
    drawn = true;
  };
  // Many events arrive while a reply streams: one frame per 30 ms at most.
  const redraw = () => {
    if (!timer) timer = setTimeout(draw, drawn ? 30 : 0);
  };

  return new Promise<void>((resolve) => {
    let done = false;
    const quit = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      unsubscribe();
      input.off("keypress", onKey);
      out.off("resize", redraw);
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      out.write("\x1b[?25h\x1b[?1049l");
      process.stderr.write(`Session saved. Go on with: ngtr -c\n`);
      resolve();
    };

    const unsubscribe = o.host.subscribe((ev) => {
      view = applyEvent(view, ev);
      const pending = view.running[o.session.id]?.pending;
      if (pending && !asking) {
        const tool = session()?.items.find((it): it is Extract<AgentItem, { kind: "tool" }> => it.kind === "tool" && it.id === pending.toolId);
        asking = {
          tool,
          resolve: (approval) => {
            asking = null;
            void o.host.handle({ type: "session.answer", id: o.session.id, approval });
            redraw();
          },
        };
      }
      // A new reply brings the view back to the bottom.
      if (ev.type === "session.changed" && ev.id === o.session.id && scroll && running()) scroll = 0;
      redraw();
    });

    const send = (text: string) => {
      note = null;
      if (running()) {
        // Sent mid-turn: added to the running turn (docs/product/desktop.md#steering).
        void o.host.handle({ type: "session.steer", id: o.session.id, text });
        return;
      }
      void o.host.handle({ type: "session.send", id: o.session.id, text, ctx: o.ctx }).catch((e: unknown) => {
        note = e instanceof Error ? e.message : String(e);
        redraw();
      });
    };

    const onKey = (typed: string | undefined, key: Key | undefined) => {
      const k: Key = key ?? { sequence: typed };
      if (asking) {
        const c = (typed ?? "").toLowerCase();
        if (c === "y") asking.resolve("once");
        else if (c === "a") asking.resolve("always");
        else if (c === "n" || k.name === "escape" || (k.ctrl && k.name === "c")) asking.resolve("deny");
        return;
      }
      if (k.ctrl && k.name === "c") {
        if (running()) void o.host.handle({ type: "session.stop", id: o.session.id });
        else if (editor.text) editor = emptyEditor(editor.history);
        else return quit();
      } else if (k.ctrl && k.name === "d") {
        if (!editor.text) return quit();
      } else if (k.name === "escape") {
        if (running()) void o.host.handle({ type: "session.stop", id: o.session.id });
      } else if (k.ctrl && k.name === "l") {
        drawn = false;
        out.write("\x1b[2J");
      } else if (k.name === "pageup") scroll = Math.min(maxScroll, scroll + Math.max(1, (out.rows || 24) - 10));
      else if (k.name === "pagedown") scroll = Math.max(0, scroll - Math.max(1, (out.rows || 24) - 10));
      else if (k.name === "tab" && k.shift) {
        mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
        void o.host.handle({ type: "session.set", id: o.session.id, set: { mode } });
      } else if (k.name === "return" || k.name === "enter") {
        const r = submit(editor);
        editor = r.editor;
        if (r.text === "/exit" || r.text === "/quit") return quit();
        if (r.text) {
          scroll = 0;
          send(r.text);
        }
      } else editor = edit(editor, k, typed);
      redraw();
    };

    readline.emitKeypressEvents(input);
    if (input.isTTY) input.setRawMode(true);
    input.resume();
    input.on("keypress", onKey);
    out.on("resize", redraw);
    out.write("\x1b[?1049h\x1b[H\x1b[2J");
    // However the process ends, the terminal comes back as it was.
    process.once("exit", () => !done && out.write("\x1b[?25h\x1b[?1049l"));
    if (o.task.trim()) send(o.task.trim());
    draw();
  });
}
