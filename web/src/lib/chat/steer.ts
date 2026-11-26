/**
 * Steering a chat reply (docs/product/web.md#message-queue): plain messages queued while a turn works join it before
 * the next tool round, so the model can change course mid-search. While the server searches or writes a deep-research
 * report for the reply, they join that run instead (`joinReply`, lib/server/replies.ts `steerReply`): the search takes
 * them between steps, searches what they ask, and the reply answers them. Only the run at the front of the chat's queue is
 * taken, so the order holds; a message with files or a /skill command (and everything after it) waits for the turn
 * to end, like the rest of the queue.
 */

export interface Queued {
  id: string;
  convId: string;
  text: string;
  attachments: readonly unknown[];
}

/** The queued messages of `convId` that can join its running turn now. */
export function steerable<T extends Queued>(queue: readonly T[], convId: string): T[] {
  const mine = queue.filter((q) => q.convId === convId);
  const end = mine.findIndex((q) => q.attachments.length > 0 || q.text.startsWith("/"));
  return end < 0 ? mine : mine.slice(0, end);
}
