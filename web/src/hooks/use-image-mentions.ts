"use client";

import { useCallback, useRef, type RefObject } from "react";

import { insertMentions, MAX_MENTIONED, mentionBefore, namePictures, picturesAfterEdit, removeMention } from "@/lib/chat/image-mentions";
import type { Attachment } from "@/types/chat";

/**
 * Pictures in a message box (lib/chat/image-mentions.ts), for the chat's composer and Code's: names them as they are
 * attached, writes `@name` at the cursor, and removes a picture together with its name, whichever of them goes.
 */
export function useImageMentions(o: {
  box: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (text: string) => void;
  attachments: Attachment[];
  setAttachments: (update: (list: Attachment[]) => Attachment[]) => void;
  /** Names already used in the conversation. */
  taken?: readonly string[];
}) {
  const { box, text, setText, attachments, setAttachments, taken = [] } = o;
  const names = attachments.filter((a) => a.kind === "image").map((a) => a.name);

  // Names given to pictures still being read, so a second paste meanwhile gets the next one.
  const pending = useRef(new Set<string>());

  // Pictures whose name was deleted from the message being written: undoing that, or pasting the name, brings them back.
  const gone = useRef<Attachment[]>([]);

  /** The user changed the text to `next`: pictures it no longer names go, and ones it names again come back. */
  const edited = (next: string) => {
    const { lost, back } = picturesAfterEdit(text, next, attachments, gone.current);
    if (!lost.length && !back.length) return;
    gone.current = [...gone.current.filter((a) => !back.includes(a) && !lost.some((b) => b.name === a.name)), ...lost];
    setAttachments((list) => [...list.filter((a) => !lost.some((b) => b.id === a.id)), ...back]);
  };
  /** The message went out. */
  const sent = useCallback(() => {
    gone.current = [];
  }, []);

  const place = useCallback(
    (next: { text: string; cursor: number }) => {
      setText(next.text);
      requestAnimationFrame(() => {
        const el = box.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(next.cursor, next.cursor);
      });
    },
    [box, setText],
  );
  /** Writes `@name` at the cursor (after the text when the box was never focused). */
  const mention = (list: readonly string[]) => {
    // The box as it is now: reading the pictures took a moment, and the user may have typed on.
    const el = box.current;
    const now = el?.value ?? text;
    if (list.length && list.length <= MAX_MENTIONED) place(insertMentions(now, el?.selectionStart ?? now.length, el?.selectionEnd ?? now.length, list));
  };
  const rename = (files: readonly File[]) => {
    const named = namePictures(files, [...taken, ...names, ...pending.current]);
    for (const f of named) pending.current.add(f.name);
    return named;
  };
  /** The files `rename` named are read: the pictures among them (`read`) are written into the message. */
  const added = (files: readonly File[], read: ReadonlySet<string>) => {
    for (const f of files) pending.current.delete(f.name);
    mention(files.filter((f) => read.has(f.name)).map((f) => f.name));
  };
  const remove = (a: Attachment) => {
    setAttachments((list) => list.filter((x) => x.id !== a.id));
    if (a.kind === "image") setText(removeMention(text, a.name));
  };
  /** Backspace right after a picture's name takes the name out whole, and the picture with it. */
  const backspace = (e: { key: string; metaKey: boolean; altKey: boolean; ctrlKey: boolean; preventDefault: () => void }): boolean => {
    const el = box.current;
    if (e.key !== "Backspace" || e.metaKey || e.altKey || e.ctrlKey || !el || el.selectionStart !== el.selectionEnd) return false;
    const at = mentionBefore(text, el.selectionStart, names);
    if (!at) return false;
    e.preventDefault();
    const cut = text.slice(0, at.start) + text.slice(el.selectionStart);
    edited(cut);
    place({ text: cut, cursor: at.start });
    return true;
  };
  return { names, rename, added, mention, remove, backspace, edited, sent };
}
