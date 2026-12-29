/**
 * The tools-only worker in a cloud sandbox (docs/product/cloud-coding.md#the-worker): it joins one relay room with its
 * one-use invitation, proves it has the run's commit, and answers allowlisted tool requests from the user's side with
 * bounded output. It never calls a model and has no key, token or transcript. The program around it is
 * desktop/cli/cloud-worker.ts, which runs the tools and fences the process's network with `fenceNetwork`.
 */

import { createChannel, joinPairing, type Channel } from "@/lib/pairing/channel";
import type { RelayLink, RelayOptions } from "@/lib/pairing/relay-client";

import { capOutput, cleanArgs, readRequest, type Invitation, type ToolResult } from "./protocol";
import { isWorkerTool, type WorkerTool } from "./worker-tools";

export type WorkerEnd = "expired" | "closed" | "wrong-commit";

export interface WorkerOptions {
  invite: Invitation;
  /** The commit the checkout is really at (`git rev-parse HEAD`). */
  head: string;
  /** Runs one allowlisted tool with checked arguments; its text output. */
  run: (name: WorkerTool, args: Record<string, unknown>) => Promise<string>;
  /** Connects to the relay (lib/pairing/relay-client.ts `connectRelay`, behind the network fence). */
  connect: (o: RelayOptions) => RelayLink;
}

export interface Worker {
  /** Settles when the worker stops: its expiry, `close`, or a checkout that isn't the run's commit. */
  done: Promise<WorkerEnd>;
  close(): void;
}

/** How often the join is posted again while the user's side isn't listening yet. */
const JOIN_RETRY_MS = 2_000;

export function startWorker(o: WorkerOptions): Worker {
  const { invite } = o;
  let end: (why: WorkerEnd) => void = () => {};
  const done = new Promise<WorkerEnd>((resolve) => (end = resolve));
  if (o.head !== invite.commit) {
    end("wrong-commit");
    return { done, close() {} };
  }
  let stopped = false;
  let link: RelayLink | null = null;
  let channel: Channel | null = null;
  let joinFrame: string | null = null;
  let finish: ((frame?: string) => Promise<CryptoKey | null>) | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lastId = 0;

  const stop = (why: WorkerEnd) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(retry);
    clearTimeout(expiry);
    link?.close();
    end(why);
  };
  const expiry = setTimeout(() => stop("expired"), Math.max(0, invite.expiresAt - Date.now()));

  const postJoin = () => {
    clearTimeout(retry);
    if (stopped || channel || !joinFrame || !link) return;
    link.post(joinFrame).catch(() => {});
    // Until the welcome comes: the user's side may not be listening yet, or the post was lost.
    retry = setTimeout(postJoin, JOIN_RETRY_MS);
  };

  const answer = (r: ToolResult) => void channel?.send(JSON.stringify(r)).catch(() => {});

  async function handle(text: string) {
    const req = readRequest(text);
    if (!req) return;
    const refuse = (error: string) => answer({ t: "result", id: req.id, ok: false, error });
    // Ids only go up: the channel already drops replayed frames; this keeps one request from running twice anyway.
    if (req.id <= lastId) return refuse("That request was already answered.");
    lastId = req.id;
    if (req.session !== invite.session) return refuse("That request is for another session.");
    if (!isWorkerTool(req.name)) return refuse(`The cloud computer doesn't run ${req.name.slice(0, 60)}.`);
    const args = cleanArgs(req.name, req.args);
    if (!args) return refuse("Those arguments can't be used here.");
    try {
      answer({ t: "result", id: req.id, ok: true, ...capOutput(await o.run(req.name, args)) });
    } catch (e) {
      refuse(e instanceof Error ? e.message.slice(0, 2000) : "The tool failed.");
    }
  }

  void (async () => {
    const joined = await joinPairing({ room: invite.room, desktopKey: invite.key }, `cloud:${invite.run}`, "code", false);
    if (stopped) return;
    joinFrame = joined.frame;
    finish = joined.finish;
    link = o.connect({
      origin: invite.origin,
      room: invite.room,
      as: "phone",
      onOnline: () => (channel ? void channel.open().catch(() => {}) : postJoin()),
      onFrame: (frame) => void take(frame),
    });
  })().catch(() => stop("closed"));

  async function take(frame: string) {
    if (stopped) return;
    if (channel) return channel.receive(frame);
    const key = await finish?.(frame);
    if (!key || channel || stopped || !link) return;
    clearTimeout(retry);
    const l = link;
    channel = createChannel({
      room: invite.room,
      key,
      role: "phone",
      post: (f) => l.post(f),
      onMessage: (text) => void handle(text),
      // The user's side (re)connected: say who this is, every time, so a page that came back knows.
      onPeer: () => void channel?.send(JSON.stringify({ t: "ready", run: invite.run, session: invite.session, commit: o.head })).catch(() => {}),
    });
    await channel.open();
  }

  return { done, close: () => stop("closed") };
}

/**
 * A `fetch` that reaches only the run's room on the relay, as the device side, with no cookies or credentials: the
 * worker program installs it as the process's `fetch`, so nothing in it can reach `/api/chat`, a model route, another
 * room or another host. Anything else throws before it leaves.
 */
export function fenceNetwork(origin: string, room: string, base: typeof fetch): typeof fetch {
  const allowed = `${origin}/api/relay/${room}?as=phone`;
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== allowed) return Promise.reject(new TypeError("The cloud worker may only reach its relay room."));
    const headers = new Headers(init?.headers);
    for (const h of ["authorization", "cookie", "proxy-authorization"]) headers.delete(h);
    return base(url, { ...init, headers, credentials: "omit" });
  };
}
