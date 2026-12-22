/**
 * The native app's connection to its host (docs/product/desktop-core.md#the-app-host): `agent-protocol/v1` as
 * `serveHost` speaks it (web/src/lib/agent/wire.ts), one message per line, for the one program that started this
 * process. Three things are added, on this connection only: questions to the app (native.ts), notices (what the main
 * process tells its windows), and bytes. The sessions live in the agent host's own process, so the view is asked for
 * there; when that process starts again, this side says hello again and the app asks for everything anew.
 */

import { PROTOCOL, type HostCommand, type HostEvent, type HostView } from "@/lib/agent/protocol";
import { parseClientMessage, type ServerMessage } from "@/lib/agent/wire";

import { answered, type AskMessage } from "./native.js";

/** Something the app's window may want to know now: a terminal's output, a download's progress. */
export interface Notice {
  t: "notice";
  channel: string;
  data: unknown;
}

/** What the connection reaches. Each rejects with the words to show. */
export interface Behind {
  view(): Promise<HostView>;
  command(cmd: HostCommand): Promise<unknown>;
  call(channel: string, arg: unknown): Promise<unknown>;
}

/** Bytes travel as `{ "$bytes": "<base64>" }`, both ways. */
export function toLine(message: ServerMessage | AskMessage | Notice): string {
  return JSON.stringify(message, function (this: Record<string, unknown>, key, value: unknown) {
    // As it was before a Buffer turned itself into JSON.
    const raw = this[key];
    if (raw instanceof Uint8Array) return { $bytes: Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString("base64") };
    return value;
  });
}

export const fromLine = (line: string): unknown =>
  JSON.parse(line, (_key, value: unknown) => {
    const bytes = value && typeof value === "object" ? (value as { $bytes?: unknown }).$bytes : undefined;
    return typeof bytes === "string" ? new Uint8Array(Buffer.from(bytes, "base64")) : value;
  });

export function serveApp(behind: Behind, write: (line: string) => void) {
  const send = (m: ServerMessage | Notice) => write(toLine(m));
  const reply = (id: number, work: Promise<unknown>) =>
    void work.then(
      (value) => send({ t: "reply", id, ok: true, value: value ?? null }),
      (e: unknown) => send({ t: "reply", id, ok: false, error: e instanceof Error ? e.message : String(e) }),
    );
  /** `early`: a view is on its way, and these events may or may not be in it. */
  let following: { kind: "no" } | { kind: "soon"; early: HostEvent[] } | { kind: "yes" } = { kind: "no" };
  const hello = () => send({ t: "hello", protocol: PROTOCOL });
  hello();

  /** Always everything, never the events since: the connection lasts as long as this process, so nothing is missed. */
  const subscribe = (id: number) => {
    const mine = { kind: "soon" as const, early: [] as HostEvent[] };
    following = mine;
    behind.view().then(
      (snapshot) => {
        if (following !== mine) return;
        following = { kind: "yes" };
        send({ t: "reply", id, ok: true, value: { snapshot } });
        for (const ev of mine.early) if (ev.seq > snapshot.seq) send({ t: "event", ev });
      },
      (e: unknown) => {
        if (following !== mine) return;
        following = { kind: "no" };
        send({ t: "reply", id, ok: false, error: e instanceof Error ? e.message : String(e) });
      },
    );
  };

  return {
    receive(line: string): void {
      let data: unknown;
      try {
        data = fromLine(line);
      } catch {
        return;
      }
      if (answered(data)) return;
      const m = parseClientMessage(data);
      if (!m) {
        const id = (data as { id?: unknown } | null)?.id;
        if (typeof id === "number") send({ t: "reply", id, ok: false, error: "Not a protocol message." });
        return;
      }
      if (m.t === "subscribe") return subscribe(m.id);
      reply(m.id, m.t === "command" ? behind.command(m.cmd) : behind.call(m.channel, m.arg));
    },
    event(ev: HostEvent): void {
      if (following.kind === "yes") send({ t: "event", ev });
      else if (following.kind === "soon") following.early.push(ev);
    },
    notice: (channel: string, data: unknown): void => send({ t: "notice", channel, data: data ?? null }),
    /** The process with the sessions started again: its events are numbered from the start. */
    restarted(): void {
      following = { kind: "no" };
      hello();
    },
  };
}
