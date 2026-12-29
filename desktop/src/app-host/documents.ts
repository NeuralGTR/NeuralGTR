/**
 * Files and folders for a knowledge base in the native app (docs/product/web.md#knowledge-bases): read here whole, by the
 * web app's own rules (web/src/lib/chat/attachments.ts), and handed to the chats' thread, which keeps their texts.
 */

import { stat } from "node:fs/promises";
import path from "node:path";

import { folderFiles, readAttachments } from "@/lib/chat/attachments";
import { translator } from "@/lib/i18n/core";
import { MAX_SOURCES } from "@/lib/knowledge/knowledge";
import type { Attachment } from "@/types/chat";

import { fileAt, filesIn, reading } from "./attachments.js";

type Command = (command: Record<string, unknown>) => Promise<unknown>;

/** `paths`: full paths of files, or of a folder. What went wrong is in the state's `knowledge.error`. */
export async function addDocuments(a: Record<string, unknown>, command: Command): Promise<void> {
  const id = typeof a.base === "string" ? a.base : "";
  const paths = (Array.isArray(a.paths) ? (a.paths as unknown[]) : []).filter((p): p is string => typeof p === "string" && path.isAbsolute(p));
  if (!id || !paths.length) return;
  let left = 0;
  const busy = async (by: number) => {
    left += by;
    await command({ type: "knowledge.reading", id, by });
  };
  await busy(1);
  const errors: string[] = [];
  const files: File[] = [];
  const read: Attachment[] = [];
  const whole = new Map<string, string>();
  try {
    for (const p of paths) {
      try {
        if (!(await stat(p)).isDirectory()) files.push(await fileAt(p));
        else {
          const found = folderFiles(await filesIn(p, MAX_SOURCES * 4), MAX_SOURCES);
          files.push(...found);
          if (!found.length) errors.push(translator("settings")("knowledge.emptyFolder"));
        }
      } catch {
        errors.push(`${path.basename(p)} could not be read.`);
      }
    }
    errors.push(
      ...(await readAttachments(files, {
        reading: { ...reading, keep: async (file, text) => void whole.set(file, text) },
        onStart: (n) => void busy(n - 1),
        onDone: () => void busy(-1),
        onRead: (x) => read.push(x),
      })),
    );
  } finally {
    // Whatever happened, nothing is being read any more.
    if (left) await busy(-left);
  }
  const documents = read.slice(0, MAX_SOURCES).map(({ full, ...x }) => (full ? { ...x, text: whole.get(x.id) ?? x.text, truncated: false } : x));
  await command({ type: "knowledge.files.add", id, files: documents, errors });
}
