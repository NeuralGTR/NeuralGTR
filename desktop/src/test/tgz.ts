import { gzipSync } from "node:zlib";

/** A `.tgz` as npm packs one, for tests: ustar entries, with a pax header for a name over 100 bytes. */
export function tgz(files: Record<string, string> | [string, string][], change?: (tar: Buffer) => void): Buffer {
  const entry = (name: string, data: Buffer, type: string) => {
    const head = Buffer.alloc(512);
    head.write(name.slice(0, 100), 0);
    head.write("0000644\0", 100);
    head.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    head.write(type, 156);
    head.write("ustar\x0000", 257, "latin1");
    head.fill(" ", 148, 156);
    head.write(`${head.reduce((n, x) => n + x, 0).toString(8).padStart(6, "0")}\0 `, 148);
    return Buffer.concat([head, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
  };
  const parts = (Array.isArray(files) ? files : Object.entries(files)).flatMap(([name, text]) => {
    const data = Buffer.from(text);
    if (name.length <= 100) return [entry(name, data, "0")];
    const rest = ` path=${name}\n`;
    let length = rest.length + 2;
    while (String(length).length + rest.length !== length) length++;
    return [entry("PaxHeader", Buffer.from(`${length}${rest}`), "x"), entry(name, data, "0")];
  });
  const tar = Buffer.concat([...parts, Buffer.alloc(1024)]);
  change?.(tar);
  return gzipSync(tar);
}
