/**
 * The user's other computers, whose models are used here (docs/product/local-anywhere.md#on-the-other-device), for the
 * native app: what Settings, Models, Your computers shows, kept current as each answers or is connected. The page's own
 * way is hooks/use-anywhere.ts.
 */

import { translator } from "@/lib/i18n/core";
import type { AnywhereComputer } from "@/lib/models/anywhere";
import { forgetComputer, onReach, reachOf, refreshComputer } from "@/lib/pairing/anywhere-client";
import { runJoin, sharingComputers } from "@/lib/pairing/anywhere-connect";
import { idleJoin, transition, type JoinEvent, type JoinState } from "@/lib/pairing/anywhere-join-machine";
import { keptComputers, onComputers, type KeptComputer } from "@/lib/pairing/anywhere-store";

import type { Command } from "./commands";
import { optional, text } from "./fields";
import type { ComputersView, OtherComputer, Told } from "./protocol";

let kept: KeptComputer[] = [];
let join: JoinState = idleJoin;
let view: ComputersView = { list: [], join: { status: "idle" } };
const watching = new Set<() => void>();

/** What a guest was given, in the words beside the models. */
function terms({ guest }: AnywhereComputer): Told[] {
  if (!guest) return [];
  const t = translator("anywhere");
  return [
    { words: t("computers.guestOf"), note: t("computers.guestNote") },
    ...(guest.left === undefined ? [] : [{ words: t("computers.guestLeft", { left: guest.left, perDay: guest.perDay }) }]),
    ...(guest.until ? [{ words: t("computers.guestUntil", { when: new Date(guest.until) }) }] : []),
  ];
}

function joinView(): ComputersView["join"] {
  switch (join.status) {
    case "idle":
      return { status: "idle" };
    case "asking":
      return { status: "asking", account: join.account, code: join.code };
    case "connected":
      return { status: "connected", line: translator("anywhere")("computers.joined", { name: join.name, count: join.models }) };
    case "failed":
      return { status: "failed", error: join.error };
  }
}

function changed(): void {
  const t = translator("anywhere");
  const next: ComputersView = {
    list: kept.map((c) => {
      const reach = reachOf(c.id);
      return { id: c.id, account: c.account ?? null, name: c.name, reach, line: t("computers.reach", { status: reach }), about: [{ words: t("computers.models", { count: c.models.length }), note: c.models.map((m) => m.id).join("\n") }, ...terms(c)] };
    }),
    join: joinView(),
  };
  if (JSON.stringify(next) === JSON.stringify(view)) return;
  view = next;
  watching.forEach((fn) => fn());
}

async function read(): Promise<void> {
  kept = await keptComputers();
  changed();
}

function dispatch(ev: JoinEvent): void {
  const { state, effects } = transition(join, ev);
  join = state;
  changed();
  for (const e of effects) runJoin(e, dispatch);
}

let started = false;
export const computersView = (): ComputersView => view;
export function onComputersView(fn: () => void): () => void {
  if (!started) {
    started = true;
    onComputers(() => void read());
    onReach(changed);
    void read();
  }
  watching.add(fn);
  return () => void watching.delete(fn);
}

export const computerCommands: Record<string, Command> = {
  /** The page is open: each is asked for its models, which says whether it's on. Answers with those of the account that are on. */
  computers: async (): Promise<OtherComputer[]> => {
    if (join.status !== "asking") join = idleJoin;
    await read();
    for (const c of kept) void refreshComputer(c.id).catch(() => undefined);
    return (await sharingComputers()).filter((c) => c.online).map(({ id, name }) => ({ id, name }));
  },
  "computers.check": async (a) => {
    // Whether it answered is in the state.
    await refreshComputer(text(a.id, "id", 200)).catch(() => undefined);
  },
  /** By its link, or one of the account's by its id there. How it goes is in the state. */
  "computers.join": async (a) => {
    const link = optional(a.link, (v) => text(v, "link", 4000));
    if (link !== undefined) return dispatch({ type: "join", target: { link, account: null } });
    const c = (await sharingComputers()).find((x) => x.id === a.account);
    if (!c) throw new Error(translator("anywhere")("errors.noAnswer"));
    dispatch({ type: "join", target: { offer: { room: c.room, desktopKey: c.key }, account: c.id } });
  },
  "computers.remove": async (a) => {
    await forgetComputer(text(a.id, "id", 200));
    await read();
  },
};
