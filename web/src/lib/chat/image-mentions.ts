/**
 * Pictures named in a message (docs/product/web.md#images-in-a-message): attaching one writes `@pasted-image-1.png` where
 * the cursor is, so "make @pasted-image-1.png look like @pasted-image-2.png" says which is which, to the reader and to
 * the model (each picture goes with its name, lib/chat/attachment-content.ts). Pure; shared by chats and Code.
 */

/** Past this many pictures at once (a folder, a zip) they are attached without being written into the text. */
export const MAX_MENTIONED = 8;

const CLIPBOARD_NAME = /^(image|unknown|blob)?(\.[a-z0-9]+)?$/i;

/**
 * The name a picture is attached under: one word, not `taken` in the conversation. A pasted screenshot, which a browser
 * calls `image.png`, becomes `pasted-image-1.png` and counts up.
 */
export function pictureName(name: string, type: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1] ?? (type.split("/")[1] || "png").replace("jpeg", "jpg").replace(/\W.*$/, "");
  if (CLIPBOARD_NAME.test(name)) {
    let n = 1;
    while (used.has(`pasted-image-${n}.${ext}`.toLowerCase()) || [...used].some((u) => u.startsWith(`pasted-image-${n}.`))) n++;
    return `pasted-image-${n}.${ext}`;
  }
  const base = name.replace(/\.[a-z0-9]+$/i, "").replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+|[-.]+$/g, "") || "image";
  let out = `${base}.${ext}`;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${base}-${n}.${ext}`;
  return out;
}

/** The files with each picture renamed by `pictureName`; other files as they are. */
export function namePictures(files: readonly File[], taken: readonly string[]): File[] {
  const used = [...taken];
  return files.map((f) => {
    if (!f.type.startsWith("image/")) return f;
    const name = pictureName(f.name, f.type, used);
    used.push(name);
    return name === f.name ? f : new File([f], name, { type: f.type, lastModified: f.lastModified });
  });
}

/** `names` written at the cursor (over the selection), with spaces where they'd touch a word; the cursor goes after them. */
export function insertMentions(text: string, start: number, end: number, names: readonly string[]): { text: string; cursor: number } {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const put = `${before && !/[\s(]$/.test(before) ? " " : ""}${names.map((n) => `@${n}`).join(" ")}${/^[\s.,;:!?)]/.test(after) ? "" : " "}`;
  return { text: before + put + after, cursor: before.length + put.length };
}

export interface MentionPart {
  text: string;
  /** Set for an `@name` of one of the pictures. */
  name?: string;
}

/** The text cut at each `@name` of a picture in `names`, for drawing those as chips. */
export function mentionParts(text: string, names: readonly string[]): MentionPart[] {
  const out: MentionPart[] = [];
  // Longest first, so `@a.png` never takes the start of `@a.png-2`.
  const known = [...names].sort((a, b) => b.length - a.length);
  let from = 0;
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
    if (i < from || (i > 0 && !/[\s(]/.test(text[i - 1]))) continue;
    const name = known.find((n) => text.startsWith(n, i + 1) && !/[\p{L}\p{N}_-]/u.test(text[i + 1 + n.length] ?? ""));
    if (!name) continue;
    if (i > from) out.push({ text: text.slice(from, i) });
    out.push({ text: `@${name}`, name });
    from = i + 1 + name.length;
  }
  if (from < text.length || !out.length) out.push({ text: text.slice(from) });
  return out;
}

/** The text without `@name`, and without the space it leaves doubled: when its picture is removed. */
export function removeMention(text: string, name: string): string {
  const parts = mentionParts(text, [name]);
  if (!parts.some((p) => p.name)) return text;
  let out = "";
  for (const p of parts) {
    if (p.name) continue;
    out += (!out || /\s$/.test(out)) && p.text.startsWith(" ") ? p.text.slice(1) : p.text;
  }
  return out;
}

/**
 * What an edit of the text does to its pictures: `lost` are the attached ones it no longer names, and `back` those lost
 * earlier (`gone`) that it names again, after an undo or a paste. One that was never named isn't touched.
 */
export function picturesAfterEdit<T extends { kind: string; name: string }>(before: string, after: string, attached: readonly T[], gone: readonly T[]): { lost: T[]; back: T[] } {
  const named = (text: string, list: readonly T[]) => {
    const found = new Set(mentionParts(text, list.map((a) => a.name)).map((p) => p.name));
    return list.filter((a) => found.has(a.name));
  };
  const lost = named(before, attached.filter((a) => a.kind === "image")).filter((a) => !after.includes(`@${a.name}`));
  const back = named(after, gone).filter((a) => !attached.some((b) => b.name === a.name));
  return { lost, back };
}

/** The picture whose `@name` (or the space after it) ends at the cursor: Backspace there removes the whole mention. */
export function mentionBefore(text: string, cursor: number, names: readonly string[]): { name: string; start: number } | null {
  let at = 0;
  for (const p of mentionParts(text, names)) {
    const end = at + p.text.length;
    if (p.name && (cursor === end || (cursor === end + 1 && text[end] === " "))) return { name: p.name, start: at };
    at = end;
  }
  return null;
}
