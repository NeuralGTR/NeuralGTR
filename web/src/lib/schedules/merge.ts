import type { ChatMessage, Conversation } from "@/types/chat";

import type { ScheduleRun } from "./schedules";

/**
 * Adds scheduled runs to their chats (docs/product/web.md#scheduled-chats): each run is the schedule's prompt and the
 * reply, with ids taken from the run, so adding the same run twice (two tabs, two devices, a pull from the start)
 * changes nothing. A chat that doesn't exist yet is made, named after the schedule. Runs for a chat that is replying
 * right now are left for later (`deferred`), so a reply in progress never has messages slipped in under it.
 */
export function mergeRuns(
  list: Conversation[],
  runs: readonly ScheduleRun[],
  titles: ReadonlyMap<string, string>,
  busy: ReadonlySet<string>,
): { list: Conversation[]; deferred: ScheduleRun[] } {
  const deferred: ScheduleRun[] = [];
  let next = list;
  for (const run of runs) {
    if (busy.has(run.chatId)) {
      deferred.push(run);
      continue;
    }
    const conv = next.find((c) => c.id === run.chatId);
    if (conv?.messages.some((m) => m.id === run.id)) continue;
    const added: ChatMessage[] = [
      {
        id: `${run.id}-q`,
        role: "user",
        content: run.prompt,
        createdAt: run.at,
        scheduled: true,
      },
      {
        id: run.id,
        role: "assistant",
        content: run.reply || `⚠️ ${run.error}`,
        createdAt: run.at,
        ...(run.search ? { search: run.search } : {}),
      },
    ];
    next = conv
      ? next.map((c) =>
          c === conv
            ? {
                ...c,
                messages: [...c.messages, ...added],
                updatedAt: Math.max(c.updatedAt, run.at),
              }
            : c,
        )
      : [
          {
            id: run.chatId,
            title: titles.get(run.scheduleId) || "Scheduled chat",
            named: true,
            messages: added,
            updatedAt: run.at,
          },
          ...next,
        ];
  }
  return { list: next, deferred };
}
