/** A GGUF file's header as bytes, for tests: numbers as 32-bit integers, true/false, strings, arrays of the last two; tensors without data. */
type Meta = string | number | boolean | boolean[] | string[];
export function ggufFile(meta: Record<string, Meta>, tensors: Record<string, number[]>): Buffer {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const u64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
  };
  const text = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
  const value = (v: Meta) => {
    if (typeof v === "string") return [u32(8), text(v)];
    if (typeof v === "number") return [u32(4), u32(v)];
    if (typeof v === "boolean") return [u32(7), Buffer.from([Number(v)])];
    const strings = v.filter((x): x is string => typeof x === "string");
    return strings.length ? [u32(9), u32(8), u64(v.length), ...strings.map(text)] : [u32(9), u32(7), u64(v.length), Buffer.from(v.map(Number))];
  };
  return Buffer.concat([
    Buffer.from("GGUF"),
    u32(3),
    u64(Object.keys(tensors).length),
    u64(Object.keys(meta).length),
    ...Object.entries(meta).flatMap(([k, v]) => [text(k), ...value(v)]),
    ...Object.entries(tensors).flatMap(([name, dims]) => [text(name), u32(dims.length), ...dims.map(u64), u32(0), u64(0)]),
  ]);
}
