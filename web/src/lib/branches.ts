/**
 * Message versions (branching). Editing a message or regenerating a reply keeps the old
 * version: the conversation stores the path being shown, and the first message of each
 * forked tail carries every version of that tail (`branches`), so ‹ 1/3 › can flip between them.
 */
import type { Branches, ChatMessage } from "@/types/chat";

const strip = (m: ChatMessage): ChatMessage => {
  const copy = { ...m };
  delete copy.branches;
  return copy;
};

/**
 * `messages` cut at `i`, with `head` as the start of a new version of the tail from `i`.
 * The old tail (and the versions before it) stay reachable from the new head.
 */
export function forkAt(messages: ChatMessage[], i: number, head: ChatMessage): ChatMessage[] {
  const old = messages.slice(i);
  if (!old.length) return [...messages, head];
  const prev = old[0].branches;
  const tails = prev ? [...prev.tails] : [];
  const live = [strip(old[0]), ...old.slice(1)];
  if (prev) tails[prev.index] = live;
  else tails.push(live);
  tails.push([strip(head)]);
  return [...messages.slice(0, i), { ...head, branches: { tails, index: tails.length - 1 } }];
}

/** The versions a regenerated reply at `i` should carry (`head` is the new, still-empty reply). */
export function forkBranches(messages: ChatMessage[], i: number, head: ChatMessage): Branches | undefined {
  return forkAt(messages, i, head).at(-1)?.branches;
}

/** Shows version `to` of the tail that starts at message `id`. */
export function switchBranch(messages: ChatMessage[], id: string, to: number): ChatMessage[] {
  const i = messages.findIndex((m) => m.id === id);
  const b = messages[i]?.branches;
  if (!b || to < 0 || to >= b.tails.length || to === b.index) return messages;
  const tails = [...b.tails];
  tails[b.index] = [strip(messages[i]), ...messages.slice(i + 1)];
  const next = tails[to];
  return [...messages.slice(0, i), { ...next[0], branches: { tails, index: to } }, ...next.slice(1)];
}
