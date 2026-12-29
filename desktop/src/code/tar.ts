/**
 * Reads the files of a `.tgz` in memory (an npm package, plugin-install.ts), on Node's zlib: nothing it holds is written
 * to disk, and links, devices and folders are skipped. Names come back as written; the caller asks for the few it knows.
 */

import { gunzipSync } from "node:zlib";

const MAX_FILES = 5000;

/** A header's text field, up to its first zero byte. */
const field = (b: Buffer, at: number, length: number) => {
  const part = b.subarray(at, at + length);
  const end = part.indexOf(0);
  return part.subarray(0, end < 0 ? length : end).toString("utf8");
};

/** The `path` of a pax header (`<length> path=<value>\n` records). */
function paxPath(data: Buffer): string | undefined {
  let at = 0;
  let found: string | undefined;
  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    const length = Number(data.subarray(at, space).toString("latin1"));
    if (space < 0 || !Number.isInteger(length) || length <= space - at || at + length > data.length) throw new Error("The archive is damaged.");
    const record = data.subarray(space + 1, at + length - 1).toString("utf8");
    if (record.startsWith("path=")) found = record.slice(5);
    at += length;
  }
  return found;
}

/** The regular files in a gzipped tar. Throws on a damaged one, on one bigger than `maxBytes`, and on a name used twice. */
export function readTgz(archive: Buffer, maxBytes: number): Map<string, Buffer> {
  let tar: Buffer;
  try {
    tar = gunzipSync(archive, { maxOutputLength: maxBytes });
  } catch {
    throw new Error("The archive is damaged or too big.");
  }
  const files = new Map<string, Buffer>();
  let longName: string | undefined;
  for (let at = 0; at + 512 <= tar.length; ) {
    const head = tar.subarray(at, at + 512);
    if (head.every((x) => x === 0)) break;
    const sum = head.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 32 : x), 0);
    const size = parseInt(field(head, 124, 12).trim() || "0", 8);
    if (parseInt(field(head, 148, 8).trim(), 8) !== sum || !Number.isInteger(size) || size < 0 || at + 512 + size > tar.length) throw new Error("The archive is damaged.");
    const data = tar.subarray(at + 512, at + 512 + size);
    const type = String.fromCharCode(head[156]);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") longName = paxPath(data) ?? longName;
    else if (type === "L") longName = field(data, 0, data.length);
    else if (type !== "g") {
      const prefix = field(head, 257, 5) === "ustar" ? field(head, 345, 155) : "";
      const name = longName ?? (prefix ? `${prefix}/${field(head, 0, 100)}` : field(head, 0, 100));
      longName = undefined;
      if (type !== "0" && type !== "\0") continue;
      if (files.has(name)) throw new Error(`The archive has ${name} twice.`);
      if (files.size >= MAX_FILES) throw new Error("The archive has too many files.");
      files.set(name, data);
    }
  }
  return files;
}
