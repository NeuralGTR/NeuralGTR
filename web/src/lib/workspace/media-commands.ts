/**
 * The pictures and videos the model made, for the native app (commands.ts; docs/product/web.md#image-and-video-generation).
 * They are kept beside the chats, not in them, so a chat synced from another device may name one that isn't here.
 */

import { writeFile } from "node:fs/promises";

import { getFullText } from "@/lib/chat/file-store";
import { mediaFileName } from "@/lib/media/media";

import type { Command, Reach } from "./commands";
import { place, text } from "./fields";
import type { MadeView } from "./protocol";

async function made(id: string, { now }: Reach) {
  const url = await getFullText(id);
  const run = now().chat.active?.messages.find((m) => m.codeRun?.media?.id === id)?.codeRun;
  const kind = run?.media?.kind ?? (url?.startsWith("data:video/") ? "video" : "image");
  return url ? { url, kind, name: mediaFileName(run?.code ?? "", kind, url) } : null;
}

export const mediaCommands: Record<string, Command> = {
  /** Null when it isn't kept here. A video comes without its data, which the window can't play: `media.save` puts it in a file. */
  media: async (a, r): Promise<MadeView | null> => {
    const m = await made(text(a.id, "id", 300), r);
    return m && { name: m.name, ...(m.kind === "image" ? { data: m.url } : {}) };
  },
  /** Written where the user chose in the window. */
  "media.save": async (a, r) => {
    const to = place(a.path);
    const m = await made(text(a.id, "id", 300), r);
    if (m) await writeFile(to, Buffer.from(m.url.slice(m.url.indexOf(",") + 1), "base64"));
  },
};
