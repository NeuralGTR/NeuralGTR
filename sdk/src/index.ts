/**
 * The NeuralGTR Code SDK (docs/product/agent-host.md#sdk), experimental: `ngtr serve` from your own program. The
 * protocol, its types, the connection and catching up after a drop are the ones the app itself uses (web/src/lib);
 * this adds the few steps every program needs: connect, choose a project and a model, send a task, answer questions.
 *
 *   const ngtr = await connect({ address: "http://127.0.0.1:4790", key: process.env.NGTR_SERVE_KEY! });
 *   const [project] = await ngtr.projects();
 *   const session = await ngtr.start({ project, model: (await ngtr.models())[0] });
 *   const turn = await session.send("Fix the failing test", { onQuestion: () => "deny" });
 *   console.log(turn.text);
 *   ngtr.close();
 */

import type { AgentItem } from "@/lib/agent/loop";
import { questionOf, type Approval, type CodeSession, type RunContext, type RunView } from "@/lib/agent/protocol";
import type { AgentClient } from "@/lib/agent/sdk";
import type { Mode } from "@/lib/agent/tools";
import type { ModelInfo } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import { connectServe, type ServeState } from "@/lib/pairing/serve-client";
import type { Attachment } from "@/types/chat";

export { PROTOCOL } from "@/lib/agent/protocol";
export type { Approval, CodeSession, HostCommand, HostEvent, HostResults, HostView, RunContext, RunView } from "@/lib/agent/protocol";
export { createClient, ProtocolError, type AgentClient, type Transport } from "@/lib/agent/sdk";
export type { ClientMessage, ServerMessage } from "@/lib/agent/wire";
export type { AgentItem, Attachment, CodeProject, Mode, ModelInfo, ServeState };

/** A tool call the agent waits with until someone allows it. */
export type Question = Extract<AgentItem, { kind: "tool" }>;

export interface ConnectOptions {
  /** Where `ngtr serve` listens, as it prints it. */
  address: string;
  /** The server's key (`ngtr serve key`). Keep it out of your code: it gives full access to the served folders. */
  key: string;
  /** Every change of the connection. A dropped one is tried again by itself. */
  onState?: (state: ServeState) => void;
  /** How long to try before giving up on the first connection. Default: 10 seconds. */
  timeoutMs?: number;
}

export interface SendOptions {
  attachments?: Attachment[];
  /**
   * Answers what the agent asks before an action. Without it the question waits, on every connected client, until
   * someone answers there. If it throws, the action is denied.
   */
  onQuestion?: (question: Question) => Approval | Promise<Approval>;
  /** The session after every change: words as they are written, tools as they run. */
  onChange?: (session: CodeSession) => void;
  /** Stops the turn. */
  signal?: AbortSignal;
}

export interface Turn {
  /** The agent's last message. */
  text: string;
  /** Everything the turn added: messages, tool calls with their output and edits, errors. */
  items: AgentItem[];
  /** Why the turn failed, if it did. */
  error: string | null;
}

export interface Session {
  readonly id: string;
  /** The session now, or null when it was deleted. */
  get(): CodeSession | null;
  /** Sends a task and waits for the turn to end. It goes on in the server when this program ends or loses its connection. */
  send(text: string, options?: SendOptions): Promise<Turn>;
  /** Adds a message to the running turn; false when nothing runs. */
  steer(text: string): Promise<boolean>;
  stop(): Promise<void>;
  delete(): Promise<void>;
}

export interface Ngtr {
  /** The protocol itself, for what has no shortcut here. */
  client: AgentClient;
  state(): ServeState;
  projects(): Promise<CodeProject[]>;
  models(): Promise<ModelInfo[]>;
  /** The sessions kept there, newest first. */
  sessions(): CodeSession[];
  /** A new session. `mode` is what the agent may do without asking; default "ask". */
  start(o: { project: CodeProject; model: ModelInfo; title?: string; mode?: Mode }): Promise<Session>;
  /** Goes on with a kept session, with its own model unless another is given. */
  open(id: string, o?: { model?: ModelInfo }): Promise<Session>;
  close(): void;
}

const DEFAULT_CONTEXT = 32_768;

export async function connect(o: ConnectOptions): Promise<Ngtr> {
  const watchers = new Set<(s: ServeState) => void>();
  const link = connectServe({
    origin: o.address,
    token: o.key,
    onState: (s) => {
      o.onState?.(s);
      for (const fn of watchers) fn(s);
    },
  });
  const { client } = link;
  await new Promise<void>((resolve, reject) => {
    const end = (error?: string) => {
      clearTimeout(timer);
      watchers.delete(see);
      if (error === undefined) return resolve();
      link.close();
      reject(new Error(error));
    };
    const see = (s: ServeState) => {
      if (s.status === "live") end();
      else if (s.status === "refused") end(s.error);
    };
    const timer = setTimeout(() => end(`No answer from ${o.address}.`), o.timeoutMs ?? 10_000);
    watchers.add(see);
  });

  const session = (id: string, project: CodeProject, model: ModelInfo, where: { sandbox: boolean; platform: string }): Session => {
    const get = () => client.view().sessions[id] ?? null;
    const ctx: RunContext = { project, model: model.id, modelInfo: model, contextTokens: model.context_length ?? DEFAULT_CONTEXT, ...where };
    return {
      id,
      get,
      send(text, opts = {}) {
        if (client.view().running[id]) return Promise.reject(new Error("A turn is running in this session: use steer(), or wait for it."));
        const before = new Set(get()?.items.map((it) => it.id));
        return new Promise<Turn>((resolve, reject) => {
          let started = false;
          let asked: string | null = null;
          const stop = () => void client.command({ type: "session.stop", id }).catch(() => undefined);
          const finish = (error?: Error) => {
            off();
            watchers.delete(lost);
            opts.signal?.removeEventListener("abort", stop);
            if (error) return reject(error);
            const items = (get()?.items ?? []).filter((it) => !before.has(it.id));
            const said = items.findLast((it) => it.kind === "assistant" && it.text.trim() !== "");
            const failed = items.findLast((it) => it.kind === "error");
            resolve({ text: said?.kind === "assistant" ? said.text : "", items, error: failed?.kind === "error" ? failed.text : null });
          };
          // A drop is waited out (the turn goes on there); a server that refuses, or closing, isn't.
          const lost = (s: ServeState) => {
            if (s.status === "refused") finish(new Error(s.error));
            else if (s.status === "closed") finish(new Error("The connection was closed. The turn goes on in ngtr serve."));
          };
          const answer = async ({ toolId, ask }: NonNullable<RunView["pending"]>) => {
            const question = get()?.items.find((it): it is Question => it.kind === "tool" && it.id === toolId);
            if (!opts.onQuestion || !question) return;
            const approval = await Promise.resolve(question).then(opts.onQuestion).catch((): Approval => "deny");
            await client.command({ type: "session.answer", id, ask, approval }).catch(() => undefined);
          };
          const off = client.onChange((view) => {
            const s = view.sessions[id];
            if (!s) return finish(new Error("The session was deleted."));
            opts.onChange?.(s);
            const run = view.running[id];
            if (run) started = true;
            else if (started) return finish();
            const pending = run?.pending ?? null;
            const question = questionOf(pending);
            if (question === asked) return;
            asked = question;
            if (pending) void answer(pending);
          });
          watchers.add(lost);
          opts.signal?.addEventListener("abort", stop);
          client.command({ type: "session.send", id, text, ctx, attachments: opts.attachments }).then(
            () => {
              if (!client.view().running[id]) finish();
            },
            (e: Error) => {
              if (!started) finish(e);
            },
          );
          if (opts.signal?.aborted) stop();
        });
      },
      steer: (text) => client.command({ type: "session.steer", id, text }),
      stop: () => client.command({ type: "session.stop", id }),
      delete: () => client.command({ type: "session.delete", id }),
    };
  };

  const projects = () => client.call<CodeProject[]>("code:projects");
  const models = () => client.call<ModelInfo[]>("code:models");
  const where = async () => {
    const { sandbox, platform } = await client.call<{ sandbox: boolean; platform: string }>("code:info");
    return { sandbox, platform };
  };
  return {
    client,
    state: link.state,
    projects,
    models,
    sessions: () => Object.values(client.view().sessions).sort((a, b) => b.updatedAt - a.updatedAt),
    async start({ project, model, title = "New session", mode = "ask" }) {
      const id = crypto.randomUUID();
      const now = Date.now();
      const made = session(id, project, model, await where());
      await client.command({ type: "session.create", session: { id, projectId: project.id, title, createdAt: now, updatedAt: now, items: [], todos: [], mode, model: model.id } });
      return made;
    },
    async open(id, { model } = {}) {
      const kept = client.view().sessions[id];
      const project = kept && (await projects()).find((p) => p.id === kept.projectId);
      if (!project) throw new Error("There is no such session here.");
      const chosen = model ?? (await models()).find((m) => m.id === kept.model);
      if (!chosen) throw new Error("The session's model isn't there any more: give another one.");
      return session(id, project, chosen, await where());
    },
    close: () => link.close(),
  };
}
