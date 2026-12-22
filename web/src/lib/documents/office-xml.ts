/**
 * Reading the zip and XML of an Office file that nobody vouches for (docs/product/code.md#file-previews): unpacking stops
 * at a size, and the XML reader takes one pass whatever the file holds, knows no DTDs or outside entities, and only
 * makes plain objects.
 */

import { strFromU8, unzipSync } from "fflate";

import { decode } from "@/lib/chat/office-text";

/** The most an Office file's parts may unpack to: its XML, and its pictures. */
export const MAX_XML_BYTES = 40 * 1024 * 1024;
export const MAX_MEDIA_BYTES = 80 * 1024 * 1024;
const MAX_DEPTH = 200;

/** The file is what it says, but bigger than the preview reads. */
export class TooLarge extends Error {}

export interface XmlNode {
  /** With its prefix, as Office writes it (`w:p`). */
  name: string;
  attrs: Map<string, string>;
  children: XmlNode[];
  text: string;
}

/** The parts of an Office file: its XML, and its pictures' bytes. */
export function unpack(bytes: Uint8Array, wanted: (name: string) => boolean, media: RegExp | null): Map<string, Uint8Array> {
  let xml = 0;
  let pictures = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (media?.test(f.name)) {
          // A document with more pictures than fit shows the first of them.
          if (pictures + f.originalSize > MAX_MEDIA_BYTES) return false;
          pictures += f.originalSize;
          return true;
        }
        if (!wanted(f.name)) return false;
        xml += f.originalSize;
        if (xml > MAX_XML_BYTES) throw new TooLarge();
        return true;
      },
    });
  } catch (e) {
    if (e instanceof TooLarge) throw e;
    throw new Error("not a valid Office file");
  }
  return new Map(Object.entries(files));
}

/** Where a tag that starts at `from` ends: the `>` that isn't in an attribute's quotes. */
function tagEnd(s: string, from: number): number {
  let quote = 0;
  for (let i = from; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 62) return i;
  }
  return -1;
}

function readAttrs(s: string): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  for (;;) {
    const eq = s.indexOf("=", i);
    if (eq < 0) return out;
    let q = eq + 1;
    while (q < s.length && s.charCodeAt(q) <= 32) q++;
    const quote = s[q];
    if (quote !== '"' && quote !== "'") return out;
    const end = s.indexOf(quote, q + 1);
    if (end < 0) return out;
    out.set(s.slice(i, eq).trim(), decode(s.slice(q + 1, end)));
    i = end + 1;
  }
}

/** The document as a tree. Throws for a DTD (Office writes none), for tags that don't match and for absurd nesting. */
export function parseXml(s: string): XmlNode {
  const root: XmlNode = { name: "", attrs: new Map(), children: [], text: "" };
  const open: XmlNode[] = [root];
  const bad = () => new Error("not valid XML");
  let i = 0;
  while (i < s.length) {
    const at = open[open.length - 1];
    const lt = s.indexOf("<", i);
    const text = s.slice(i, lt < 0 ? s.length : lt);
    if (text) at.text += decode(text);
    if (lt < 0) break;
    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4);
      if (end < 0) throw bad();
      i = end + 3;
      continue;
    }
    if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt + 9);
      if (end < 0) throw bad();
      at.text += s.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (s[lt + 1] === "!") throw bad();
    const end = tagEnd(s, lt + 1);
    if (end < 0) throw bad();
    i = end + 1;
    if (s[lt + 1] === "?") continue;
    if (s[lt + 1] === "/") {
      if (open.length < 2 || s.slice(lt + 2, end).trim() !== at.name) throw bad();
      open.pop();
      continue;
    }
    const closed = s[end - 1] === "/";
    const tag = s.slice(lt + 1, closed ? end - 1 : end);
    const space = tag.search(/\s/);
    const node: XmlNode = { name: space < 0 ? tag : tag.slice(0, space), attrs: readAttrs(space < 0 ? "" : tag.slice(space)), children: [], text: "" };
    at.children.push(node);
    if (!closed) {
      if (open.push(node) > MAX_DEPTH) throw bad();
    }
  }
  if (open.length !== 1) throw bad();
  return root;
}

export const part = (files: Map<string, Uint8Array>, name: string): XmlNode | null => {
  const bytes = files.get(name);
  return bytes ? parseXml(strFromU8(bytes)) : null;
};

export const child = (n: XmlNode | null | undefined, name: string): XmlNode | undefined => n?.children.find((c) => c.name === name);
export const childrenOf = (n: XmlNode | null | undefined, name: string): XmlNode[] => n?.children.filter((c) => c.name === name) ?? [];

/** The first `name` anywhere below. */
export function find(n: XmlNode | null | undefined, name: string): XmlNode | undefined {
  for (const c of n?.children ?? []) {
    const hit = c.name === name ? c : find(c, name);
    if (hit) return hit;
  }
  return undefined;
}

/** A part's relationships: id to the part it names. Ones outside the file are left out, so nothing is ever fetched. */
export function relationships(files: Map<string, Uint8Array>, of: string): Map<string, string> {
  const slash = of.lastIndexOf("/");
  const folder = of.slice(0, slash);
  const out = new Map<string, string>();
  for (const r of childrenOf(child(part(files, `${folder}/_rels/${of.slice(slash + 1)}.rels`), "Relationships"), "Relationship")) {
    const id = r.attrs.get("Id");
    const target = r.attrs.get("Target");
    if (!id || !target || r.attrs.get("TargetMode") === "External") continue;
    const steps = target.startsWith("/") ? [] : folder.split("/");
    for (const s of target.split("/")) {
      if (s === "..") steps.pop();
      else if (s && s !== ".") steps.push(s);
    }
    out.set(id, steps.join("/"));
  }
  return out;
}
