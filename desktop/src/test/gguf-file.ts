/** A GGUF file's header as bytes, for tests: numbers as 32-bit integers, true/false arrays, strings; tensors without data. */
export function ggufFile(meta: Record<string, string | number | boolean[]>, tensors: Record<string, number[]>): Buffer {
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
  const value = (v: string | number | boolean[]) =>
    typeof v === "string" ? [u32(8), text(v)] : typeof v === "number" ? [u32(4), u32(v)] : [u32(9), u32(7), u64(v.length), Buffer.from(v.map(Number))];
  return Buffer.concat([
    Buffer.from("GGUF"),
    u32(3),
    u64(Object.keys(tensors).length),
    u64(Object.keys(meta).length),
    ...Object.entries(meta).flatMap(([k, v]) => [text(k), ...value(v)]),
    ...Object.entries(tensors).flatMap(([name, dims]) => [text(name), u32(dims.length), ...dims.map(u64), u32(0), u64(0)]),
  ]);
}
